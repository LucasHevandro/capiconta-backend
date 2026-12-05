import { CategoryKind } from '../generated/prisma/client';

export const DEFAULT_CATEGORIES: {
    name: string;
    kind: CategoryKind;
    color: string;
}[] = [
        { name: 'Salário', kind: CategoryKind.INCOME, color: '#1D5FD1' },
        { name: 'Renda extra', kind: CategoryKind.INCOME, color: '#3B82F6' },
        { name: 'Moradia', kind: CategoryKind.EXPENSE, color: '#0F5C46' },
        { name: 'Mercado', kind: CategoryKind.EXPENSE, color: '#0F8F7A' },
        { name: 'Transporte', kind: CategoryKind.EXPENSE, color: '#8A6A00' },
        { name: 'Lazer', kind: CategoryKind.EXPENSE, color: '#E0643A' },
        { name: 'Saúde', kind: CategoryKind.EXPENSE, color: '#B8461B' },
        { name: 'Assinaturas', kind: CategoryKind.EXPENSE, color: '#7C5CC4' },
        { name: 'Compras', kind: CategoryKind.EXPENSE, color: '#C2417A' },
        { name: 'Dívidas', kind: CategoryKind.EXPENSE, color: '#5B6762' },
        { name: 'Outros', kind: CategoryKind.EXPENSE, color: '#9AA39F' },
    ];