import { useState } from "react";
import type {
  UserApprovalRequest,
  UserQuestionRequest,
} from "../../shared/ai-types";
import { invoke } from "./bridge";

export function Approval({
  request,
  onDone,
}: {
  request: UserApprovalRequest;
  onDone: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function answer(decision: "allow-once" | "reject") {
    setBusy(true);
    setError("");
    try {
      await invoke("ai.userApproval.answer", {
        reqId: request.reqId,
        decision,
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pet-interaction" aria-label="工具执行审批">
      <strong>需要你的确认</strong>
      <p>{request.toolName}</p>
      <p>{request.reason}</p>
      {request.preview && <pre>{request.preview}</pre>}
      <div className="pet-row">
        <button disabled={busy} onClick={() => void answer("reject")}>
          拒绝
        </button>
        <button
          className="primary"
          disabled={busy || Date.now() >= request.expiresAtMs}
          onClick={() => void answer("allow-once")}
        >
          允许这一次
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function Questions({
  request,
  onDone,
}: {
  request: UserQuestionRequest;
  onDone: () => void;
}): JSX.Element {
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const complete = request.questions.every(
    (q) => answers[q.id]?.length || custom[q.id]?.trim(),
  );
  return (
    <form
      className="pet-interaction"
      onSubmit={(e) => {
        e.preventDefault();
        if (!complete || busy) return;
        setBusy(true);
        setError("");
        void invoke("ai.userQuestion.answer", {
          reqId: request.reqId,
          answers: request.questions.map((q) => ({
            id: q.id,
            selected: answers[q.id] ?? [],
            ...(custom[q.id]?.trim() ? { custom: custom[q.id].trim() } : {}),
          })),
        })
          .then(onDone)
          .catch((e) => setError((e as Error).message))
          .finally(() => setBusy(false));
      }}
    >
      <strong>小猫想确认一下</strong>
      {request.questions.map((q) => (
        <fieldset key={q.id} disabled={busy}>
          <legend>{q.question}</legend>
          {q.detail && <p>{q.detail}</p>}
          {q.options?.map((o) => (
            <label className="pet-check" key={o.label}>
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={q.id}
                checked={answers[q.id]?.includes(o.label) ?? false}
                onChange={(e) => {
                  setAnswers((prev) => ({
                    ...prev,
                    [q.id]: q.multiSelect
                      ? e.target.checked
                        ? [...(prev[q.id] ?? []), o.label]
                        : (prev[q.id] ?? []).filter((x) => x !== o.label)
                      : [o.label],
                  }));
                  if (!q.multiSelect)
                    setCustom((prev) => ({ ...prev, [q.id]: "" }));
                }}
              />
              <span>
                {o.label}
                {o.description && <small>{o.description}</small>}
              </span>
            </label>
          ))}
          <label>
            补充回答
            <input
              aria-label={`${q.question}：补充回答`}
              value={custom[q.id] ?? ""}
              onChange={(e) => {
                setCustom({ ...custom, [q.id]: e.target.value });
                if (!q.multiSelect) setAnswers({ ...answers, [q.id]: [] });
              }}
            />
          </label>
        </fieldset>
      ))}
      <button className="primary" disabled={!complete || busy}>
        {busy ? "提交中…" : "提交回答"}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
