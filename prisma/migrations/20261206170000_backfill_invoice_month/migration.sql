-- R5 do code review: grava a fatura (invoice_month) nos lançamentos de cartão que
-- ainda não têm. Até aqui ela era calculada na hora, pela data e pelos dias de
-- fechamento/vencimento ATUAIS do cartão; mudar esses dias mexia em faturas antigas.
-- As regras abaixo são as mesmas de src/cards/invoice.ts, para nada mudar de lugar.

-- Compras e estornos no cartão: a primeira fatura que fecha depois da data
UPDATE transactions AS t
SET invoice_month = calc.invoice_month
FROM (
    SELECT
        tx.id,
        (
            SELECT to_char(m.invoice_start, 'YYYY-MM')
            FROM generate_series(0, 3) AS k
            CROSS JOIN LATERAL (
                SELECT (date_trunc('month', tx.date) + make_interval(months => k))::date AS invoice_start
            ) AS m
            CROSS JOIN LATERAL (
                -- vence depois do dia de fechamento: fecha no próprio mês; senão, no mês anterior
                SELECT CASE
                    WHEN COALESCE(a.due_day, 10) > COALESCE(a.closing_day, 1) THEN m.invoice_start
                    ELSE (m.invoice_start - INTERVAL '1 month')::date
                END AS closing_month
            ) AS cm
            CROSS JOIN LATERAL (
                -- dia de fechamento limitado ao último dia do mês (31 em fevereiro → 28/29)
                SELECT cm.closing_month + (
                    LEAST(
                        COALESCE(a.closing_day, 1),
                        EXTRACT(DAY FROM (cm.closing_month + INTERVAL '1 month' - INTERVAL '1 day'))::int
                    ) - 1
                ) AS closing_date
            ) AS cd
            WHERE tx.date < cd.closing_date
            ORDER BY k
            LIMIT 1
        ) AS invoice_month
    FROM transactions AS tx
    JOIN accounts AS a ON a.id = tx.account_id
    WHERE a.type = 'CREDIT_CARD'
      AND tx.type <> 'TRANSFER'
      AND tx.invoice_month IS NULL
) AS calc
WHERE t.id = calc.id
  AND calc.invoice_month IS NOT NULL;

-- Pagamentos de fatura (transferência para o cartão): o mês em que foram feitos
UPDATE transactions AS t
SET invoice_month = to_char(t.date, 'YYYY-MM')
FROM accounts AS a
WHERE a.id = t.destination_account_id
  AND a.type = 'CREDIT_CARD'
  AND t.type = 'TRANSFER'
  AND t.invoice_month IS NULL;