/**
 * Texto do lembrete diário, a partir das próximas contas (as mesmas do Início).
 * Só avisa quando há algo para hoje ou amanhã; as atrasadas entram como complemento,
 * para não mandar o mesmo aviso todo dia por uma conta antiga.
 */

export interface ReminderItem {
    description: string;
    type: 'INCOME' | 'EXPENSE';
    amount: number;
    /** AAAA-MM-DD */
    date: string;
}

export interface ReminderMessage {
    title: string;
    body: string;
}

/** Quantas linhas cabem no corpo antes do "e mais N" */
const MAX_LINES = 4;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Soma dias a uma data AAAA-MM-DD */
export function addDays(date: string, days: number) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function reminderMessage(items: ReminderItem[], today: string): ReminderMessage | null {
    const tomorrow = addDays(today, 1);
    const soon = items
        .filter((i) => i.date === today || i.date === tomorrow)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === 'EXPENSE' ? -1 : 1));
    if (soon.length === 0) return null;

    const overdue = items.filter((i) => i.date < today && i.type === 'EXPENSE').length;
    const when = (i: ReminderItem) => (i.date === today ? 'Hoje' : 'Amanhã');
    const value = (i: ReminderItem) => `${i.type === 'INCOME' ? 'receber' : 'pagar'} ${brl.format(i.amount)}`;
    const overdueLine = overdue > 0 ? `E ${plural(overdue, 'conta atrasada', 'contas atrasadas')}.` : null;

    if (soon.length === 1) {
        const [item] = soon;
        return {
            title: `${when(item)}: ${item.description}`,
            body: [`Para ${value(item)}.`, overdueLine].filter(Boolean).join('\n'),
        };
    }

    const allToday = soon.every((i) => i.date === today);
    const allTomorrow = soon.every((i) => i.date === tomorrow);
    const title = allToday
        ? `${plural(soon.length, 'conta', 'contas')} para hoje`
        : allTomorrow
            ? `${plural(soon.length, 'conta', 'contas')} para amanhã`
            : `${plural(soon.length, 'conta', 'contas')} para hoje e amanhã`;

    const lines = soon.slice(0, MAX_LINES).map((i) => `${allToday || allTomorrow ? '' : `${when(i)} · `}${i.description}: ${value(i)}`);
    if (soon.length > MAX_LINES) lines.push(`e mais ${soon.length - MAX_LINES}`);
    if (overdueLine) lines.push(overdueLine);
    return { title, body: lines.join('\n') };
}