import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { V3StoreError } from './store/shared.js';

export const SANDBOX_CEILINGS = {
  RUNTIME_PROVIDER: 'local_isolated_sandbox', // Production deploys Cloud Run Jobs per MASTER_DOCUMENTATION.md §7.7.1
  MAX_TIMEOUT_MS: 60_000,
  MAX_OUTPUT_BYTES: 1024 * 1024, // 1 MiB
  MAX_MEMORY_BYTES: 2 * 1024 * 1024 * 1024, // 2 GiB
  MAX_SCRATCH_BYTES: 256 * 1024 * 1024, // 256 MiB
};

const HARNESS_PY = `
import builtins
import io
import json
import os
import sys

SCRATCH_DIR = os.path.realpath(sys.argv[1])
INPUT_PATH = os.path.realpath(os.path.join(SCRATCH_DIR, "input.json"))
USER_CODE_PATH = os.path.realpath(os.path.join(SCRATCH_DIR, "user_code.py"))

# 1. Scrub process environment completely inside child
for k in list(os.environ.keys()):
    if k not in ("PATH", "LANG", "LC_ALL", "PYTHONDONTWRITEBYTECODE"):
        del os.environ[k]
os.environ["HOME"] = SCRATCH_DIR
os.environ["TMPDIR"] = SCRATCH_DIR

# 2. Enforce OS resource ceilings when available (Linux/macOS)
try:
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
    resource.setrlimit(resource.RLIMIT_FSIZE, (256 * 1024 * 1024, 256 * 1024 * 1024))
except Exception:
    pass

# 3. Deny-all outbound network & subprocess execution
import socket
def _deny_net(*args, **kwargs):
    raise PermissionError("NETWORK_EGRESS_DENIED: Outbound network access is disabled in Space Mango Python runtime.")

socket.socket = _deny_net
socket.create_connection = _deny_net
socket.getaddrinfo = _deny_net

import subprocess
def _deny_subproc(*args, **kwargs):
    raise PermissionError("PROCESS_ESCAPE_DENIED: Subprocess execution is disabled in Space Mango Python runtime.")

subprocess.Popen = _deny_subproc
subprocess.run = _deny_subproc
subprocess.call = _deny_subproc
subprocess.check_output = _deny_subproc
os.system = _deny_subproc
os.popen = _deny_subproc
if hasattr(os, "fork"):
    os.fork = _deny_subproc
if hasattr(os, "execv"):
    os.execv = _deny_subproc
if hasattr(os, "execve"):
    os.execve = _deny_subproc

# 4. Jail filesystem access strictly to the per-run scratch directory
_orig_open = builtins.open
def _jailed_open(file, mode="r", *args, **kwargs):
    if isinstance(file, (str, bytes, os.PathLike)):
        resolved = os.path.realpath(os.fspath(file))
        if not (resolved == SCRATCH_DIR or resolved.startswith(SCRATCH_DIR + os.sep)):
            raise PermissionError("FILESYSTEM_ESCAPE_DENIED: Access outside ephemeral scratch directory is blocked.")
        if resolved == INPUT_PATH and any(m in str(mode) for m in ("w", "a", "+", "x")):
            raise PermissionError("INPUT_READONLY: Snapshot input is read-only.")
    return _orig_open(file, mode, *args, **kwargs)

with _orig_open(INPUT_PATH, "r", encoding="utf-8") as f:
    snapshot = json.load(f)

with _orig_open(USER_CODE_PATH, "r", encoding="utf-8") as f:
    user_source = f.read()

builtins.open = _jailed_open
io.open = _jailed_open

namespace = {"__name__": "__space_mango_user__"}
exec(compile(user_source, "user_code.py", "exec"), namespace)

if "run" not in namespace or not callable(namespace["run"]):
    raise ValueError("Python artifact must define a callable run(snapshot) function.")

result = namespace["run"](snapshot)
encoded = json.dumps({"ok": True, "result": result}, ensure_ascii=False)
sys.stdout.write(encoded)
sys.stdout.flush()
`;

/**
 * Runs a single Python artifact inside an ephemeral, scrubbed, deny-all-network,
 * filesystem-jailed local sandbox with strict timeout, output cap, and guaranteed cleanup.
 * Fail-closed: never falls back to unisolated host execution.
 */
export async function executePythonSandbox({
  sourceCode,
  snapshot,
  timeoutMs = 15_000,
  maxOutputBytes = SANDBOX_CEILINGS.MAX_OUTPUT_BYTES,
  pythonBin = process.env.SPACE_MANGO_PYTHON_BIN || 'python3',
  isCancelled = null,
}) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_PYTHON_SANDBOX !== '1') {
    throw new V3StoreError(
      503,
      'SANDBOX_ISOLATION_REQUIRED',
      'Local Python execution is disabled in production; isolated ComputeRunner required.'
    );
  }
  const effectiveTimeout = Math.min(Math.max(200, Number(timeoutMs) || 15_000), SANDBOX_CEILINGS.MAX_TIMEOUT_MS);
  const scratchDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-py-run-'));
  let cleanupError = null;

  try {
    const harnessPath = path.join(scratchDir, 'harness.py');
    const inputPath = path.join(scratchDir, 'input.json');
    const userPath = path.join(scratchDir, 'user_code.py');

    await fs.writeFile(harnessPath, HARNESS_PY, { mode: 0o400 });
    await fs.writeFile(inputPath, JSON.stringify(snapshot ?? {}), { mode: 0o400 });
    await fs.writeFile(userPath, String(sourceCode || ''), { mode: 0o400 });

    const minimalEnv = {
      PATH: '/usr/bin:/bin:/usr/local/bin',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      HOME: scratchDir,
      TMPDIR: scratchDir,
      PYTHONDONTWRITEBYTECODE: '1',
    };

    const result = await new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(pythonBin, ['-I', '-B', harnessPath, scratchDir], {
          cwd: scratchDir,
          env: minimalEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(new V3StoreError(503, 'SANDBOX_BOOT_FAILED', `Failed to launch isolated Python sandbox: ${err.message}`));
        return;
      }

      const stdoutChunks = [];
      const stderrChunks = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let settled = false;

      const finishError = (status, code, message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancelPoller) clearInterval(cancelPoller);
        try { child.kill('SIGKILL'); } catch { /* noop */ }
        reject(new V3StoreError(status, code, message));
      };

      const timer = setTimeout(() => {
        finishError(408, 'RUNTIME_TIMED_OUT', `Python run exceeded ${effectiveTimeout}ms timeout.`);
      }, effectiveTimeout);

      const cancelPoller =
        typeof isCancelled === 'function'
          ? setInterval(async () => {
              try {
                if (await isCancelled()) {
                  finishError(499, 'RUNTIME_CANCELLED', 'Python run was cancelled.');
                }
              } catch { /* ignore poll errors */ }
            }, 150)
          : null;

      child.stdout.on('data', (chunk) => {
        if (settled) return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > maxOutputBytes) {
          finishError(413, 'OUTPUT_LIMIT_EXCEEDED', `Python output exceeded ${maxOutputBytes} byte limit.`);
          return;
        }
        stdoutChunks.push(chunk);
      });

      child.stderr.on('data', (chunk) => {
        if (settled) return;
        stderrBytes += chunk.length;
        if (stderrBytes <= 32 * 1024) stderrChunks.push(chunk);
      });

      child.on('error', (err) => {
        finishError(503, 'SANDBOX_BOOT_FAILED', `Isolated Python sandbox unavailable: ${err.message}`);
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancelPoller) clearInterval(cancelPoller);

        const stdoutStr = Buffer.concat(stdoutChunks).toString('utf8').trim();
        const stderrStr = Buffer.concat(stderrChunks).toString('utf8').trim();
        if (code !== 0) {
          const errCode = stderrStr.includes('NETWORK_EGRESS_DENIED')
            ? 'NETWORK_EGRESS_DENIED'
            : stderrStr.includes('FILESYSTEM_ESCAPE_DENIED')
              ? 'FILESYSTEM_ESCAPE_DENIED'
              : stderrStr.includes('PROCESS_ESCAPE_DENIED')
                ? 'PROCESS_ESCAPE_DENIED'
                : 'RUNTIME_EXECUTION_FAILED';
          reject(new V3StoreError(400, errCode, stderrStr.slice(0, 600) || `Python exited with code ${code}.`));
          return;
        }
        try {
          const parsed = JSON.parse(stdoutStr);
          resolve({
            output: parsed.result,
            outputBytes: stdoutBytes,
            provider: SANDBOX_CEILINGS.RUNTIME_PROVIDER,
          });
        } catch {
          reject(new V3StoreError(400, 'MALFORMED_RUNTIME_OUTPUT', 'Python sandbox returned non-JSON output.'));
        }
      });
    });

    return result;
  } finally {
    try {
      await fs.rm(scratchDir, { recursive: true, force: true });
    } catch (err) {
      cleanupError = err;
    }
  }
}
