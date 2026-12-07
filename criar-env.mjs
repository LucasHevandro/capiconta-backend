// Recria .env e .env.test a partir dos examples. Não sobrescreve arquivo que já existe.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const secret = () => randomBytes(48).toString('base64url');

function criar(destino, origem, preencher = (texto) => texto) {
    if (existsSync(destino)) {
        console.log(`${destino} já existe, mantido como está.`);
        return;
    }
    writeFileSync(destino, preencher(readFileSync(origem, 'utf8')));
    console.log(`${destino} criado.`);
}

criar('.env', '.env.example', (texto) =>
    texto
        .replace('JWT_SECRET=""', `JWT_SECRET="${secret()}"`)
        .replace('JWT_REFRESH_SECRET=""', `JWT_REFRESH_SECRET="${secret()}"`),
);
criar('.env.test', '.env.test.example');