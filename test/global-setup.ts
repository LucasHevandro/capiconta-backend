import { execSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadE2eEnv, ROOT } from './e2e-env';

const STARTUP_TIMEOUT_MS = 30_000;

/**
 * Aplica as migrations no banco de testes e sobe a API compilada (dist/main.js)
 * como um processo de verdade: os testes batem nela por HTTP, passando por
 * tudo o que o main.ts configura (prefixo, ValidationPipe, helmet, trust proxy).
 */
export default async function globalSetup() {
    const env = loadE2eEnv();
    const childEnv = { ...process.env, ...env.serverEnv };

    execSync('npx prisma migrate deploy', {
        cwd: ROOT,
        env: childEnv,
        stdio: 'inherit',
    });

    const main = join(ROOT, 'dist', 'main.js');
    if (!existsSync(main)) {
        throw new Error('dist/main.js não encontrado. Rode "npm run build" antes.');
    }

    const log = createWriteStream(join(ROOT, 'e2e-server.log'));
    const server = spawn(process.execPath, [main], {
        cwd: ROOT,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.pipe(log);
    server.stderr.pipe(log);
    globalThis.__E2E_SERVER__ = server;

    try {
        await waitForServer(env.baseUrl, () => server.exitCode !== null);
    } catch (err) {
        server.kill();
        throw err;
    }
}

async function waitForServer(baseUrl: string, exited: () => boolean) {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;

    while (Date.now() < deadline) {
        if (exited()) {
            throw new Error('A API encerrou ao subir. Veja o e2e-server.log.');
        }
        try {
            const res = await fetch(`${baseUrl}/api/v1/auth/me`);
            if (res.status === 401) return;
        } catch {
            // ainda subindo
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error(
        `A API não respondeu em ${baseUrl} dentro de ${STARTUP_TIMEOUT_MS / 1000}s. Veja o e2e-server.log.`,
    );
}