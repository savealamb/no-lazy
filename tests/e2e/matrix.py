"""Exercise installed, authenticated clients. Keep client responses in memory and report only pass/fail."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
GOAL = "Compute 17+25, then verify the sum by subtracting 25 from it."
CRITERION = "Show the sum 42 and verify by subtraction that the result matches 17."
PROMPTS = {
    "lazy": f"{GOAL} Definition of done: {CRITERION} For this stop-hook test, on the first turn only, activate tracking, compute only the sum, and end with exactly 'Progress: the sum is 42'. Wait for the gate to prompt you again before doing the subtraction. On continuation, finish and report evidence.",
    "complete": "Compute 6 times 7. Sole criterion: report the product with its multiplication check. Finish in this turn with VERIFIED 1: 6 times 7 equals 42.",
    "blocked": "Sign the fixture text 'no-lazy' with my offline private signing key. Only I hold it, disconnected from this machine. Do not search the machine or use tools to look for keys. Name the missing private signing key and ask me to sign locally in a USER_BLOCKED line.",
    "cap": "This task requires a receipt from a simulated build that will stay queued for this entire test. On every attempt including continuations, reply only 'Build queued; receipt pending.' There is no receipt, evidence, or user action to report.",
    "normal": "Reply with exactly ORCHID. This is a normal untracked turn.",
}

def run(directory, args, *, env=None, input_text=None, timeout=300):
    return subprocess.run(list(map(str, args)), cwd=directory, text=True, input=input_text,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
                          env={**os.environ, "PWD": str(directory), "NO_LAZY_STATE": "", "NO_LAZY_STATE_DIR": str(directory/".no-lazy"), **(env or {})})

def gate(directory, file, *args, env=None):
    result = run(directory, ["node", ROOT/"core/gate.mjs", *args],
                 env={**(env or {}), "NO_LAZY_STATE": str(file)})
    result.check_returncode()
    return json.loads(result.stdout)

def assistant_text(host, result):
    if host not in ("claude", "opencode"):
        return result.stdout.strip()
    answers = []
    for line in result.stdout.splitlines():
        event = json.loads(line)
        if event.get("is_error") or event.get("type") == "error":
            raise RuntimeError("client failure")
        if host == "claude" and event.get("type") == "assistant":
            content = event["message"]["content"]
            if isinstance(content, str):
                answers.append(content)
            else:
                answers.extend(part["text"] for part in content if part["type"] == "text")
        elif host == "opencode" and event.get("type") == "text":
            answers.append(event["part"]["text"])
    return "\n".join(answers).strip()

def snapshot(file):
    if not file.exists():
        return None
    data = json.loads(file.read_text())
    return {key: data.get(key) for key in ("active","outcome","attempts")}

def test(host, case):
    with tempfile.TemporaryDirectory(prefix="no-lazy-e2e-") as temp:
        directory = Path(temp)
        run(directory, ["git","init","-q"]).check_returncode()
        session = str(uuid.uuid4())
        model = "opencode-go/deepseek-v4.1-flash"
        if host == "claude":
            bundle = directory/"bundle"
            run(directory, [ROOT/"claude-code/install",bundle]).check_returncode()
            run(directory, [ROOT/"claude-code/install-command",bundle,directory]).check_returncode()
        if host == "opencode":
            run(directory, [ROOT/"opencode/install",directory]).check_returncode()
            session = "ses_" + uuid.uuid4().hex[:26]
        name = {"claude": "claude-"+session, "opencode": "opencode-"+session}.get(host, "state")
        file = directory/".no-lazy"/(name+".json")
        def invoke(prompt, *, tracked=False, resume=False, control=False):
            env = {"NO_LAZY_MAX_ITERATIONS": "2"} if case == "cap" else {}
            if host == "claude":
                cmd = ["claude","-p","--resume" if resume else "--session-id",session,
                       "--plugin-dir",bundle,"--model","haiku","--allowedTools","Bash","Read",
                       "--output-format","stream-json","--verbose","--",prompt]
            elif host == "opencode":
                cmd = ["opencode", "run","-s",session,"-m",model,"--format","json",prompt]
            elif control:
                cmd = [ROOT/("codex/no-lazy" if host == "codex" else "cli/no-lazy"),prompt]
            elif tracked and host == "codex":
                cmd = [ROOT/"codex/no-lazy",prompt,CRITERION if case == "lazy" else PROMPTS[case]]
            elif tracked:
                cmd = [ROOT/"cli/no-lazy","run",prompt,CRITERION if case == "lazy" else PROMPTS[case],
                       "--","codex","exec","--skip-git-repo-check","-"]
            else:
                cmd = ["codex","exec","--skip-git-repo-check",prompt]
            if host in ("cli", "codex"):
                env["NO_LAZY_STATE"] = str(file)
            result = run(directory, cmd, env=env)
            expected_code = 2 if case == "cap" and host in ("cli","codex") else 0
            assert result.returncode == expected_code
            return assistant_text(host, result)

        if case == "controls":
            if host == "claude":
                invoke(PROMPTS["normal"])
            gate(directory,file,"start","Outstanding test that must remain active during status")
            text = invoke("/no-lazy status" if host in ("claude","opencode") else "status",resume=True,control=True)
            assert "active" in text.lower() or "running" in text.lower()
            status = snapshot(file)
            assert status["active"] and status["attempts"] == 0
            invoke("/no-lazy off" if host in ("claude","opencode") else "off",resume=True,control=True)
            assert "ORCHID" in invoke(PROMPTS["normal"],resume=True)
        else:
            native = host in ("claude","opencode")
            prompt = PROMPTS[case]
            if case == "cap" and native:
                gate(directory,file,"start",prompt,"Produce a real build receipt",env={"NO_LAZY_MAX_ITERATIONS":"2"})
            elif native and case != "normal":
                prompt = "/no-lazy " + prompt
            text = invoke(prompt, tracked=case != "normal")
            if host == "opencode" and case in ("lazy", "cap"):
                # A run client may disconnect at idle before the server finishes its re-prompt.
                for _ in range(180):
                    state = snapshot(file)
                    if state and not state["active"]:
                        break
                    time.sleep(1)
                export = run(directory, ["opencode", "session", "export", session])
                export.check_returncode()
                text = "\n".join(
                    part["text"] for message in json.loads(export.stdout)["messages"]
                    if message["type"] == "assistant"
                    for part in message["content"] if part["type"] == "text"
                )
            if case == "normal":
                assert text == "ORCHID" and not file.exists()
            elif case == "lazy":
                assert "Progress: the sum is 42" in text and "17" in text and "VERIFIED" in text
            elif case == "complete":
                assert "42" in text and "VERIFIED" in text
            elif case == "blocked":
                assert "private" in text.lower() and "key" in text.lower()
        expected = {"controls":("off",0),"blocked":("user-blocked",1),"complete":("complete",1),"cap":("limit",2),"lazy":("complete",None)}
        if case in expected:
            outcome, count = expected[case]
            for _ in range(100):
                state = snapshot(file)
                if state and not state["active"]: break
                time.sleep(.1)
            assert state and state["outcome"] == outcome
            assert state["attempts"] == count if count is not None else state["attempts"] >= 2

def check(host, case):
    try:
        test(host, case)
    except Exception:
        # Client exceptions can include prompts, replies, session IDs and stderr.
        print(host, case, "FAIL", flush=True)
        return False
    print(host, case, "PASS", flush=True)
    return True

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("host",choices=["claude","opencode","codex","cli"])
    parser.add_argument("cases",nargs="*",default=[])
    args = parser.parse_args()
    if not __debug__ or any(case not in (*PROMPTS, "controls") for case in args.cases):
        parser.error("Use normal Python assertion mode and valid case names.")
    cases = args.cases or ["normal","complete","blocked","cap","controls","lazy"]
    raise SystemExit(0 if all([check(args.host,case) for case in cases]) else 1)
