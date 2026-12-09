import { addDays, reminderMessage, type ReminderItem } from './reminder-message';

const today = '2026-12-10';
const item = (description: string, date: string, amount = 100, type: ReminderItem['type'] = 'EXPENSE'): ReminderItem => ({
    description,
    date,
    amount,
    type,
});

describe('lembrete diário', () => {
    it('sem nada para hoje ou amanhã, não avisa (nem por conta atrasada)', () => {
        expect(reminderMessage([item('Internet', '2026-12-01'), item('Aluguel', '2026-12-15')], today)).toBeNull();
    });

    it('uma conta só: o nome no título e o valor no corpo', () => {
        expect(reminderMessage([item('Internet', today, 120)], today)).toEqual({
            title: 'Hoje: Internet',
            body: 'Para pagar R$\u00a0120,00.',
        });
    });

    it('salário a receber amanhã', () => {
        expect(reminderMessage([item('Salário', '2026-12-11', 4053.39, 'INCOME')], today)).toEqual({
            title: 'Amanhã: Salário',
            body: 'Para receber R$\u00a04.053,39.',
        });
    });

    it('hoje e amanhã juntos, saídas antes das entradas, e as atrasadas no fim', () => {
        const message = reminderMessage(
            [
                item('Salário', today, 4053.39, 'INCOME'),
                item('Fatura Nubank', '2026-12-11', 812.4),
                item('Internet', today, 120),
                item('Energia', '2026-12-02', 187.35),
            ],
            today,
        );
        expect(message).toEqual({
            title: '3 contas para hoje e amanhã',
            body: [
                'Hoje · Internet: pagar R$\u00a0120,00',
                'Hoje · Salário: receber R$\u00a04.053,39',
                'Amanhã · Fatura Nubank: pagar R$\u00a0812,40',
                'E 1 conta atrasada.',
            ].join('\n'),
        });
    });

    it('muitas contas: as 4 primeiras e "e mais N"', () => {
        const items = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => item(name, today));
        const message = reminderMessage(items, today)!;
        expect(message.title).toBe('6 contas para hoje');
        expect(message.body.split('\n')).toEqual([
            'A: pagar R$\u00a0100,00',
            'B: pagar R$\u00a0100,00',
            'C: pagar R$\u00a0100,00',
            'D: pagar R$\u00a0100,00',
            'e mais 2',
        ]);
    });

    it('soma dias atravessando o mês e o ano', () => {
        expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
        expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    });
});