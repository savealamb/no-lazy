"""Exercise installed, authenticated clients. Write only task-related conversation events."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "tests/e2e/results"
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
                          env={**os.environ, "PWD": str(directory), "NO_LAZY_STATE_DIR": str(directory/".no-lazy"), **(env or {})})

def gate(directory, file, *args, env=None):
    result = run(directory, ["node", ROOT/"core/gate.mjs", *args],
                 env={**(env or {}), "NO_LAZY_STATE": str(file)})
    result.check_returncode()
    return json.loads(result.stdout)

def transcript(host, result):
    events = []
    if host == "claude":
        for line in result.stdout.splitlines():
            event = json.loads(line)
            if event.get("type") in ("assistant", "user"):
                content = event["message"]["content"]
                if isinstance(content, str):
                    content = [{"type": "text", "text": content}]
                for part in content:
                    if part.get("type") == "text":
                        events.append([event["type"], part["text"]])
                    if part.get("type") == "tool_use":
                        events.append(["tool", part["name"]])
            elif event.get("is_error"):
                events.append(["error", event.get("result")])
    elif host == "opencode":
        for line in result.stdout.splitlines():
            event = json.loads(line)
            if event["type"] == "text":
                events.append(["assistant", event["part"]["text"]])
            elif event["type"] == "tool_use":
                events.append(["tool", event["part"]["tool"]])
            elif event["type"] == "error":
                events.append(["error", event["error"].get("message")])
    else:
        events.extend(["assistant", text] for text in result.stdout.strip().splitlines() if text)
        events.extend(["gate", text] for text in result.stderr.splitlines() if text.startswith("no-lazy "))
    return events

def snapshot(file):
    if not file.exists():
        return None
    data = json.loads(file.read_text())
    return {key: data.get(key) for key in ("active","outcome","attempts","maxIterations","lastReason")}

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
        record = {"client": host, "case": case, "turns": []}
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
            result = run(directory, cmd, env=env)
            events = transcript(host,result)
            record["turns"].append({"prompt":prompt,"exit":result.returncode,"events":events})
            expected_code = 2 if case == "cap" and host in ("cli","codex") else 0
            assert result.returncode == expected_code, (result.returncode, result.stderr[-450:])
            assert not any(role == "error" for role,_ in events), events
            return "\n".join(str(text) for _,text in events)
        try:
            if case == "controls":
                if host == "claude":
                    invoke(PROMPTS["normal"])
                gate(directory,file,"start","Outstanding test that must remain active during status")
                text = invoke("/no-lazy status" if host in ("claude","opencode") else "status",resume=True,control=True)
                assert "active" in text.lower() or "running" in text.lower(), text
                record["status"] = snapshot(file)
                assert record["status"]["active"] and record["status"]["attempts"] == 0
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
                    dialogue = []
                    for message in json.loads(export.stdout)["messages"]:
                        if message["type"] == "user":
                            dialogue.append(["user", message["text"]])
                        elif message["type"] == "assistant":
                            dialogue.extend(["assistant", part["text"]] for part in message["content"] if part["type"] == "text")
                    record["session_transcript"] = dialogue
                    text = "\n".join(value for role,value in dialogue if role == "assistant")
                if case == "normal":
                    answers = [value.strip() for role,value in record["turns"][-1]["events"] if role == "assistant"]
                    assert answers == ["ORCHID"] and not file.exists(), answers
                elif case == "lazy":
                    assert "Progress: the sum is 42" in text and "17" in text and "VERIFIED" in text, text
                elif case == "complete":
                    assert "42" in text and "VERIFIED" in text, text
                elif case == "blocked":
                    assert "private" in text.lower() and "key" in text.lower(), text
            expected = {"controls":("off",0),"blocked":("user-blocked",1),"complete":("complete",1),"cap":("limit",2),"lazy":("complete",None)}
            if case in expected:
                outcome, count = expected[case]
                for _ in range(100):
                    state = snapshot(file)
                    if state and not state["active"]: break
                    time.sleep(.1)
                assert state and state["outcome"] == outcome, state
                assert state["attempts"] == count if count is not None else state["attempts"] >= 2, state
            record["passed"] = True
        except Exception as error:
            record["passed"] = False
            record["failure"] = str(error)[-1200:]
        record["final_state"] = snapshot(file)
        out = RESULTS/host
        out.mkdir(parents=True, exist_ok=True)
        (out/(case+".json")).write_text(json.dumps(record,indent=2)+"\n")
        print(host,case,"PASS" if record["passed"] else "FAIL",record.get("failure",""),flush=True)
        return record["passed"]

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("host",choices=["claude","opencode","codex","cli"])
    parser.add_argument("cases",nargs="*",default=[])
    args = parser.parse_args()
    cases = args.cases or ["normal","complete","blocked","cap","controls","lazy"]
    raise SystemExit(0 if all([test(args.host,case) for case in cases]) else 1)
