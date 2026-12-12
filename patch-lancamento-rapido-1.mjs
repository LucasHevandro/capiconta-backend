import { readFileSync, writeFileSync } from 'node:fs';
const patches = [
    {
        "file": "src/transactions/transactions.service.ts",
        "reps": [
            [
                "    toDateOnly,\n",
                "    toDateOnly,\n    todayDateOnly,\n"
            ],
            [
                "import { payslipTotals } from '../recurrences/payslip';\n",
                "import { payslipTotals } from '../recurrences/payslip';\nimport { pickShortcuts, rankSuggestions } from './suggestions';\n"
            ],
            [
                "            items: items.map((t) => this.toResponse(t)),\n",
                "            items: items.map((t) => this.toResponse(t)),\n        };\n    }\n\n    // ─── Sugestões (lançamento rápido) ──────────────────────────────────────\n    /**\n     * O que a pessoa mais lança à mão nos últimos 4 meses: atalhos de um toque e a lista que a\n     * tela usa para preencher categoria e conta pela descrição. Ficam de fora os lançamentos que o\n     * app gera sozinho (contas fixas, parcelas seguintes, dívidas, metas e investimentos) e os de\n     * contas ou categorias arquivadas.\n     */\n    async suggestions(userId: string) {\n        const today = todayDateOnly();\n        const rows = await this.prisma.transaction.findMany({\n            where: {\n                userId,\n                date: { gte: toDateOnly(shiftDate(today, -4)), lte: toDateOnly(today) }, // shiftDate anda em meses\n                recurrenceId: null,\n                OR: [{ installmentNumber: null }, { installmentNumber: 1 }],\n                debtPayment: { is: null },\n                goalContribution: { is: null },\n                investmentOperation: { is: null },\n                investmentIncome: { is: null },\n                account: { archived: false },\n                AND: [\n                    { OR: [{ categoryId: null }, { category: { archived: false } }] },\n                    { OR: [{ destinationAccountId: null }, { destinationAccount: { archived: false } }] },\n                ],\n            },\n            select: {\n                type: true,\n                description: true,\n                categoryId: true,\n                accountId: true,\n                destinationAccountId: true,\n                amount: true,\n                installmentTotal: true,\n                date: true,\n            },\n            orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],\n            take: 3000,\n        });\n\n        const ranked = rankSuggestions(\n            rows.map((r) => ({\n                type: r.type,\n                description: r.description,\n                categoryId: r.categoryId,\n                accountId: r.accountId,\n                destinationAccountId: r.destinationAccountId,\n                // Parcelada: o valor da compra inteira, que é o que a pessoa digita\n                amount: r.amount.toNumber() * (r.installmentTotal ?? 1),\n                date: formatDateOnly(r.date),\n            })),\n            today,\n        );\n        const toResponse = (s: (typeof ranked)[number]) => ({ ...s, amount: formatMoney(s.amount) });\n        return {\n            shortcuts: pickShortcuts(ranked).map(toResponse),\n            history: ranked.slice(0, 150).map(toResponse),\n"
            ]
        ]
    },
    {
        "file": "src/transactions/transactions.controller.ts",
        "reps": [
            [
                "        return this.transactions.findAll(userId, query);\n",
                "        return this.transactions.findAll(userId, query);\n    }\n\n    // Antes de ':id'\n    @Get('suggestions')\n    @ApiOperation({ summary: 'Atalhos e histórico para o lançamento rápido (o que mais se repete)' })\n    suggestions(@CurrentUser('id') userId: string) {\n        return this.transactions.suggestions(userId);\n"
            ]
        ]
    }
];
// Confere tudo antes de gravar: se um trecho não bater, nenhum arquivo muda
const results = [];
for (const { file, reps } of patches) {
    let text = readFileSync(file, 'utf8');
    const crlf = text.includes('\r\n');
    if (crlf) text = text.replace(/\r\n/g, '\n');
    for (const [from, to] of reps) {
        const count = text.split(from).length - 1;
        if (count !== 1) {
            console.error(`${file}: trecho encontrado ${count} vezes (esperado 1). Nada foi alterado.\n${from}`);
            process.exit(1);
        }
        text = text.replace(from, () => to);
    }
    results.push([file, crlf ? text.replace(/\n/g, '\r\n') : text]);
}
for (const [file, text] of results) {
    writeFileSync(file, text);
    console.log('ok', file);
}