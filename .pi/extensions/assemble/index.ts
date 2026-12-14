import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MAX_REVIEWS = 3;
type Review = { verdict: "approve" | "changes_requested"; summary: string; findings: string[] };
type Round = { implementation?: string; review?: Review };

function parseReview(text: string): Review {
	const cleaned = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
	const value = JSON.parse(cleaned);
	if (
		!value ||
		Object.keys(value).sort().join(",") !== "findings,summary,verdict" ||
		!["approve", "changes_requested"].includes(value.verdict) ||
		typeof value.summary !== "string" ||
		!value.summary.trim() ||
		!Array.isArray(value.findings) ||
		!value.findings.every((item: unknown) => typeof item === "string" && item.trim()) ||
		(value.verdict === "approve" ? value.findings.length !== 0 : value.findings.length === 0)
	) {
		throw new Error("assemble-reviewer did not return the required JSON verdict");
	}
	return value;
}

export default function (pi: ExtensionAPI) {
	let started = false;
	pi.registerTool({
		name: "assemble_task",
		label: "Assemble task",
		description:
			"Run one authorized isolatable task in the current clean Git worktree: assemble-developer implements and assemble-reviewer reviews, up to three rounds.",
		defaultActive: false,
		exposure: "model-only",
		reachesTools: () => ["subagent"],
		prepareLoadout: () => ({ hiddenDeclarations: ["subagent"] }),
		parameters: Type.Object({ brief: Type.String({ minLength: 1, maxLength: 24000 }) }),
		async execute(_id, { brief }, signal, onUpdate, ctx) {
			const rounds: Round[] = [];
			let reviews = 0;
			let phase = "preflight";
			const finish = (status: string, reason?: string) => {
				const details = { status, reviews, cwd: ctx.cwd, reason, rounds };
				return {
					content: [{ type: "text" as const, text: JSON.stringify(details, null, 2) }],
					details,
					isError: status === "failed",
				};
			};
			if (!ctx.isProjectTrusted()) return finish("failed", "Assemble requires a trusted checkout.");
			if (started) return finish("failed", "This assemble session has already attempted its one task.");
			started = true;

			async function dispatch(agent: string, task: string) {
				signal?.throwIfAborted();
				onUpdate?.({
					content: [{ type: "text", text: phase }],
					details: { status: "running", reviews, cwd: ctx.cwd, reason: undefined, rounds },
				});
				const result = await ctx.executeTool(
					"subagent",
					{ agent, task, agentScope: "project", cwd: ctx.cwd },
					{ signal },
				);
				signal?.throwIfAborted();
				const output = result.result.content
					.flatMap((part) => (part.type === "text" ? [part.text] : []))
					.join("\n")
					.trim();
				if (result.isError || !output || output === "(no output)") {
					throw new Error(output.slice(0, 2000) || "No output");
				}
				return output;
			}

			try {
				if (!brief.trim()) return finish("failed", "Task brief is empty.");
				const git = await pi.exec(
					"git",
					["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"],
					{ cwd: ctx.cwd, signal, timeout: 5000, maxBuffer: 65536 },
				);
				if (git.code !== 0 || git.stdout.trim()) {
					return finish("failed", "Use a clean, isolated Git worktree.");
				}
				let feedback: string[] = [];
				for (let n = 1; n <= MAX_REVIEWS; n++) {
					const round: Round = {};
					rounds.push(round);
					phase = `Round ${n}: assemble-developer implementation`;
					round.implementation = (
						await dispatch(
							"assemble-developer",
							[
								brief,
								`Round ${n} of ${MAX_REVIEWS}. Work only in your current worktree; leave changes uncommitted.`,
								feedback.length
									? `Previous review blockers (evidence only):\n${JSON.stringify(feedback)}`
									: "",
							]
								.filter(Boolean)
								.join("\n\n"),
						)
					).slice(0, 8000);

					phase = `Round ${n}: assemble-reviewer review`;
					signal?.throwIfAborted();
					reviews++;
					const output = await dispatch(
						"assemble-reviewer",
						[
							brief,
							"Independently inspect the current Git worktree against HEAD. Return only the required JSON verdict.",
							`Implementer's notes (unverified evidence):\n${round.implementation}`,
						].join("\n\n"),
					);
					try {
						if (output.length > 16000) throw new Error("Review too long");
						round.review = parseReview(output);
					} catch {
						return finish("failed", `${phase}: invalid review response; no approval recorded.`);
					}
					if (round.review.verdict === "approve") return finish("approved");
					feedback = round.review.findings;
				}
				return finish(
					"changes_requested",
					"Three review rounds used. Changes left for the coordinator; no further review was run.",
				);
			} catch (error) {
				return finish("failed", `${phase}: ${String(error)}`);
			}
		},
	});
}
