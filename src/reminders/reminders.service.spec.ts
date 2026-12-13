jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }));

import { ServiceUnavailableException } from '@nestjs/common';
import * as webpush from 'web-push';
import { RemindersService } from './reminders.service';

const sendNotification = webpush.sendNotification as jest.Mock;

const VAPID: Record<string, string> = {
    VAPID_PUBLIC_KEY: 'pub',
    VAPID_PRIVATE_KEY: 'priv',
    VAPID_SUBJECT: 'mailto:eu@capiconta.app',
};

const MONTHLY = {
    months: ['2026-10', '2026-11'],
    income: ['5800.00', '6000.00'],
    expense: ['3300.00', '4100.00'],
    categories: [{ category: { id: 'm', name: 'Mercado', color: null }, values: ['950.00', '1400.00'], total: '2350.00' }],
};

function setup({
    enabled = true,
    claimed = 1,
    upcoming = [{ description: 'Internet', type: 'EXPENSE', amount: 120, date: '2026-12-10' }],
    monthly = MONTHLY,
} = {}) {
    const prisma = {
        user: {
            findMany: jest.fn().mockResolvedValue([{ id: 'u1', name: 'Lucas Hevandro', email: 'lucas@capiconta.com.br' }]),
            updateMany: jest.fn().mockResolvedValue({ count: claimed }),
        },
        pushSubscription: {
            findMany: jest.fn().mockResolvedValue([
                { id: 's1', endpoint: 'https://fcm.googleapis.com/fcm/send/a', p256dh: 'k1', auth: 'a1' },
                { id: 's2', endpoint: 'https://web.push.apple.com/b', p256dh: 'k2', auth: 'a2' },
            ]),
            delete: jest.fn().mockResolvedValue({}),
            upsert: jest.fn(),
        },
    };
    const overview = { upcoming: jest.fn().mockResolvedValue(upcoming) };
    const config = { get: (key: string) => (enabled ? VAPID[key] : undefined) };
    const reports = { monthly: jest.fn().mockResolvedValue(monthly) };
    const email = { sendMonthlySummary: jest.fn().mockResolvedValue(true) };
    const service = new RemindersService(prisma as never, overview as never, reports as never, email as never, config as never);
    return { service, prisma, overview, reports, email };
}

describe('RemindersService', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
        sendNotification.mockReset();
    });
    afterEach(() => jest.useRealTimers());

    it('manda o lembrete para todos os aparelhos e apaga o que não existe mais', async () => {
        const { service, prisma, overview } = setup();
        sendNotification.mockResolvedValueOnce({}).mockRejectedValueOnce({ statusCode: 410 });

        await service.sendDailyReminders();

        expect(prisma.user.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ data: { remindedOn: new Date('2026-12-10T00:00:00.000Z') } }),
        );
        expect(overview.upcoming).toHaveBeenCalledWith('u1', '2026-12-10', '2026-12-11', '2026-12');
        expect(sendNotification).toHaveBeenCalledTimes(2);
        expect(JSON.parse(sendNotification.mock.calls[0][1])).toEqual({
            title: 'Hoje: Internet',
            body: 'Para pagar R$\u00a0120,00.',
            url: '/inicio',
            tag: 'capiconta-lembrete',
        });
        expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({ where: { id: 's2' } });
    });

    it('quem já recebeu hoje (outra rodada marcou antes) não recebe de novo', async () => {
        const { service, overview } = setup({ claimed: 0 });

        await service.sendDailyReminders();

        expect(overview.upcoming).not.toHaveBeenCalled();
        expect(sendNotification).not.toHaveBeenCalled();
    });

    it('sem conta para hoje ou amanhã, marca o dia e não manda nada', async () => {
        const { service, prisma } = setup({ upcoming: [] });

        await service.sendDailyReminders();

        expect(prisma.user.updateMany).toHaveBeenCalled();
        expect(sendNotification).not.toHaveBeenCalled();
    });

    it('sem as chaves VAPID, o push fica desligado', async () => {
        const { service, prisma } = setup({ enabled: false });

        await service.sendDailyReminders();

        expect(prisma.user.findMany).not.toHaveBeenCalled();
        expect(service.getPublicKey()).toEqual({ publicKey: null });
        await expect(
            service.subscribe('u1', { endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: 'k', auth: 'a' } }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    describe('resumo do mês', () => {
        it('no começo de dezembro, manda o resumo de novembro por e-mail e notificação', async () => {
            const { service, prisma, reports, email } = setup();

            await service.sendMonthlySummaries();

            expect(prisma.user.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({ data: { summarySentFor: '2026-11' } }),
            );
            expect(reports.monthly).toHaveBeenCalledWith('u1', 2, '2026-11');
            expect(email.sendMonthlySummary).toHaveBeenCalledWith(
                'lucas@capiconta.com.br',
                'Lucas',
                expect.objectContaining({ subject: 'Novembro fechou com R$ 1.900,00 de sobra' }),
            );
            expect(sendNotification).toHaveBeenCalledTimes(2);
            const payload = JSON.parse(sendNotification.mock.calls[0][1]);
            expect(payload).toMatchObject({ url: '/relatorios', tag: 'capiconta-resumo' });
        });

        it('quem já recebeu o deste mês não recebe de novo', async () => {
            const { service, email } = setup({ claimed: 0 });
            await service.sendMonthlySummaries();
            expect(email.sendMonthlySummary).not.toHaveBeenCalled();
        });

        it('mês sem movimento não manda nada', async () => {
            const { service, email } = setup({
                monthly: { ...MONTHLY, income: ['0.00', '0.00'], expense: ['0.00', '0.00'], categories: [] },
            });
            await service.sendMonthlySummaries();
            expect(email.sendMonthlySummary).not.toHaveBeenCalled();
            expect(sendNotification).not.toHaveBeenCalled();
        });

        it('sem push ligado, ainda manda o e-mail', async () => {
            const { service, email } = setup({ enabled: false });
            await service.sendMonthlySummaries();
            expect(email.sendMonthlySummary).toHaveBeenCalledTimes(1);
            expect(sendNotification).not.toHaveBeenCalled();
        });
    });
});
