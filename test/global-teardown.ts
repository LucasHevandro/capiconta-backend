import './e2e-env';

export default async function globalTeardown() {
    const server = globalThis.__E2E_SERVER__;
    if (!server || server.exitCode !== null) return;

    await new Promise<void>((resolve) => {
        server.once('exit', () => resolve());
        server.kill();
        setTimeout(resolve, 5_000).unref();
    });
}