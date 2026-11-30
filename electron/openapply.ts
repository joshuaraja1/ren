import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

export function wantsOpenApplyQueue(question: string): boolean {
  return /^(?:please\s+)?(?:(?:start|run)\s+open\s*apply|(?:prepare|refresh)\s+(?:my|the)\s+(?:job\s+)?application\s+queue)[.!?]?$/i.test(question.trim());
}

export async function prepareOpenApplyQueue(signal: AbortSignal, env = process.env): Promise<string> {
  const root = env.REN_OPENAPPLY_DIR;
  const node = env.REN_OPENAPPLY_NODE;
  const paths = [env.OPENAPPLY_INPUT, env.OPENAPPLY_CANDIDATE, env.OPENAPPLY_PREFERENCES, env.OPENAPPLY_STATE, env.OPENAPPLY_OUTPUT];
  if (![root, node, ...paths].every((path) => path && isAbsolute(path))) {
    return "OpenApply needs its runner and private profile paths configured before it can prepare your queue.";
  }

  try {
    const { stdout } = await execute(node!, [join(root!, "dist/src/cli.js")], {
      cwd: root, env: {
        ...Object.fromEntries(["HOME", "PATH", "TMPDIR"].flatMap((key) => env[key] ? [[key, env[key]]] : [])),
        OPENAPPLY_INPUT: paths[0],
        OPENAPPLY_CANDIDATE: paths[1],
        OPENAPPLY_PREFERENCES: paths[2],
        OPENAPPLY_STATE: paths[3],
        OPENAPPLY_OUTPUT: paths[4],
      },
      signal, timeout: 120_000, maxBuffer: 256 * 1024,
    });
    const count = stdout.match(/^Prepared (\d+) application handoff\(s\) in /m)?.[1];
    return count === undefined
      ? "OpenApply finished, but I couldn't verify the queue count."
      : `OpenApply prepared ${count} application handoff(s) for review.`;
  } catch {
    return signal.aborted ? "OpenApply was stopped." : "OpenApply couldn't prepare the queue. Check the runner and private profile configuration.";
  }
}
