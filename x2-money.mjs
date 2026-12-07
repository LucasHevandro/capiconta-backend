// X2: troca o round/money local de 5 services pelo formatMoney de src/common/money.ts.
// Rode na raiz do backend: node x2-money.mjs   (depois pode apagar este arquivo)
import { readFileSync, writeFileSync } from 'node:fs';

const FILES = [
    'src/overview/overview.service.ts',
    'src/goals/goals.service.ts',
    'src/forecast/forecast.service.ts',
    'src/budgets/budgets.service.ts',
    'src/debts/payoff-plan.service.ts',
];
const IMPORT = "import { formatMoney } from '../common/money';";

for (const file of FILES) {
    const original = readFileSync(file, 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    let text = original.replace(/\r\n/g, '\n');

    if (text.includes(IMPORT)) {
        console.log(`${file}: já estava convertido`);
        continue;
    }

    const helpers =
        'const round = (value: number) => Math.round(value * 100) / 100;\n' +
        'const money = (value: number) => round(value).toFixed(2);\n';
    if (!text.includes(helpers)) throw new Error(`${file}: não achei o round/money local`);
    text = text.replace(helpers, '');

    // money( → formatMoney(, sem mexer em nomes como xmoney( ou obj.money(
    const before = text;
    text = text.replace(/(?<![\w.])money\(/g, 'formatMoney(');
    const count = (text.match(/formatMoney\(/g) ?? []).length - (before.match(/formatMoney\(/g) ?? []).length;

    // import logo depois do import de '../common/month'
    const anchor = text.indexOf("from '../common/month';");
    if (anchor === -1) throw new Error(`${file}: não achei o import de ../common/month`);
    const lineEnd = text.indexOf('\n', anchor) + 1;
    text = text.slice(0, lineEnd) + IMPORT + '\n' + text.slice(lineEnd);

    writeFileSync(file, text.replace(/\n/g, eol));
    console.log(`${file}: ${count} trocas`);
}