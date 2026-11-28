// Seed idempotente de demonstração para portfólio (D-101).
// Uso: `npm run db:seed-demo -- --owner-id <uuid-do-usuario-demo>` (ou env DEMO_OWNER_ID).
// Nunca altera dados de outras contas; pula com segurança se o conjunto "[DEMO]" já existir para o ownerId.

import { z } from "zod";

import { calculateMaxBid, FORMULA_VERSION } from "@/domain/finance/calculator";
import { emptyDiligenceChecklist } from "@/domain/lots/diligence";
import { auditNoticeText } from "@/domain/lots/notice-audit";
import { applyRate, bps, cents } from "@/domain/money";

import { readFlag, runCli } from "./lib/cli";

const DEMO_PREFIX = "[DEMO] ";
const uuidSchema = z.uuid();

const SAMPLE_NOTICE_TEXT =
  "EDITAL DE LEILÃO EXTRAJUDICIAL. Comissão do leiloeiro: 5% sobre o valor de arremate. " +
  "Taxa administrativa de R$ 1.250,00 por lote. Débitos de IPVA, multas e licenciamento anteriores " +
  "limitados a R$ 500,00 por conta do arrematante. Prazo de pagamento: 48 horas após o encerramento. " +
  "Estadia diária de R$ 85,00 após o 5º dia útil. Veículo vendido no estado em que se encontra, sem garantia, " +
  "com pequena monta registrada no histórico.";

async function main() {
  const { db } = await import("@/server/db");

  const rawOwnerId = readFlag("--owner-id") ?? process.env.DEMO_OWNER_ID ?? "";
  const parsedOwner = uuidSchema.safeParse(rawOwnerId.trim());
  if (!parsedOwner.success) {
    throw new Error("Informe um UUID válido de conta de demonstração via --owner-id <uuid> ou DEMO_OWNER_ID.");
  }
  const ownerId = parsedOwner.data;

  // Análises fixadas e revisões de resultado são imutáveis por trigger no Postgres (D-16):
  // se a conta já possui leilões [DEMO], encerra sem duplicar nem tentar deletar registros imutáveis.
  const existingDemo = await db.auction.count({
    where: { ownerId, name: { startsWith: DEMO_PREFIX } },
  });
  if (existingDemo > 0) {
    process.stdout.write(
      `Seed demo já aplicado para ownerId=${ownerId} (${existingDemo} leilões [DEMO] encontrados). Nada a fazer.\n`,
    );
    return;
  }

  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const daysAhead = (days: number) => new Date(now.getTime() + days * 86_400_000);

  const noticeAudit = {
    auditedAt: now.toISOString(),
    sourceLabel: "Edital Demo #2026-01",
    result: auditNoticeText(SAMPLE_NOTICE_TEXT),
  };

  // 5 lotes arrematados e vendidos (populam Carteira + Calibração 2.0 com n = 5 >= 3).
  const soldCases = [
    {
      lotNumber: "101",
      brand: "Chevrolet",
      model: "Onix",
      version: "1.0 LT Turbo",
      year: 2022,
      km: 42_000,
      market: 6_600_000,
      repair: 250_000,
      doc: 160_000,
      transport: 90_000,
      finalBid: 4_150_000,
      salePrice: 6_350_000,
      realRepair: 295_000,
      realDoc: 175_000,
      boughtDaysAgo: 62,
      soldDaysAgo: 18,
    },
    {
      lotNumber: "102",
      brand: "Hyundai",
      model: "HB20",
      version: "1.0 Sense",
      year: 2021,
      km: 55_000,
      market: 5_800_000,
      repair: 200_000,
      doc: 150_000,
      transport: 80_000,
      finalBid: 3_600_000,
      salePrice: 5_650_000,
      realRepair: 240_000,
      realDoc: 165_000,
      boughtDaysAgo: 54,
      soldDaysAgo: 14,
    },
    {
      lotNumber: "103",
      brand: "Volkswagen",
      model: "Polo",
      version: "1.0 TSI Comfortline",
      year: 2022,
      km: 38_000,
      market: 7_900_000,
      repair: 300_000,
      doc: 170_000,
      transport: 110_000,
      finalBid: 4_950_000,
      salePrice: 7_700_000,
      realRepair: 340_000,
      realDoc: 180_000,
      boughtDaysAgo: 48,
      soldDaysAgo: 10,
    },
    {
      lotNumber: "104",
      brand: "Fiat",
      model: "Strada",
      version: "1.4 Endurance CS",
      year: 2021,
      km: 68_000,
      market: 7_400_000,
      repair: 280_000,
      doc: 160_000,
      transport: 95_000,
      finalBid: 4_600_000,
      salePrice: 7_250_000,
      realRepair: 310_000,
      realDoc: 170_000,
      boughtDaysAgo: 42,
      soldDaysAgo: 7,
    },
    {
      lotNumber: "105",
      brand: "Toyota",
      model: "Corolla",
      version: "2.0 XEi",
      year: 2020,
      km: 61_000,
      market: 10_800_000,
      repair: 350_000,
      doc: 190_000,
      transport: 120_000,
      finalBid: 6_850_000,
      salePrice: 10_550_000,
      realRepair: 380_000,
      realDoc: 205_000,
      boughtDaysAgo: 38,
      soldDaysAgo: 4,
    },
  ] as const;

  await db.$transaction(
    async (tx) => {
      await tx.userPreference.upsert({
        where: { ownerId },
        create: {
          ownerId,
          buyerProfile: null,
          radiusKm: 250,
          onboardingCompletedAt: now,
        },
        update: { onboardingCompletedAt: now },
      });

      const pastAuction = await tx.auction.create({
        data: {
          ownerId,
          name: `${DEMO_PREFIX}Freitas Leiloeiro — Financeiras SP`,
          auctioneer: "Freitas Leiloeiro",
          origin: "financial",
          status: "finished",
          startsAt: daysAgo(65),
        },
        select: { id: true },
      });

      const openAuction = await tx.auction.create({
        data: {
          ownerId,
          name: `${DEMO_PREFIX}Superbid — Frota e Seguradoras`,
          auctioneer: "Superbid",
          origin: "insurer",
          status: "scheduled",
          startsAt: daysAhead(2),
        },
        select: { id: true },
      });

      for (const item of soldCases) {
        const riskReserveCents = applyRate(cents(item.market), bps(500));
        const desiredMarginCents = applyRate(cents(item.market), bps(1500));
        const outcome = calculateMaxBid({
          marketValue: cents(item.market),
          repairCost: cents(item.repair),
          documentationCost: cents(item.doc),
          transportCost: cents(item.transport),
          tiresCost: cents(0),
          serviceCost: cents(80_000),
          otherFees: cents(125_000),
          debtsCost: cents(50_000),
          sellingCost: cents(100_000),
          taxCost: cents(120_000),
          commissionMode: "percentage",
          commissionFixed: null,
          commissionRateBps: bps(500),
          riskReserve: riskReserveCents,
          riskReserveRateBps: bps(500),
          desiredMargin: desiredMarginCents,
          desiredMarginRateBps: bps(1500),
        });
        if (outcome.kind !== "viable") continue;

        const lot = await tx.lot.create({
          data: {
            ownerId,
            auctionId: pastAuction.id,
            lotNumber: item.lotNumber,
            brand: item.brand,
            model: item.model,
            vehicleVersion: item.version,
            modelYear: item.year,
            manufactureYear: item.year - 1,
            mileageKm: item.km,
            currentBidCents: item.finalBid,
            currentBidObservedAt: daysAgo(item.boughtDaysAgo),
            isFollowed: false,
          },
          select: { id: true },
        });

        const fixedAt = daysAgo(item.boughtDaysAgo + 2);
        const analysis = await tx.analysis.create({
          data: {
            ownerId,
            lotId: lot.id,
            version: 1,
            status: "fixed",
            formulaVersion: FORMULA_VERSION,
            marketValueCents: item.market,
            repairCostCents: item.repair,
            documentationCostCents: item.doc,
            transportCostCents: item.transport,
            tiresCostCents: 0,
            serviceCostCents: 80_000,
            otherFeesCents: 125_000,
            debtsCostCents: 50_000,
            sellingCostCents: 100_000,
            taxCostCents: 120_000,
            commissionMode: "percentage",
            commissionRateBps: 500,
            riskReserveCents,
            riskReserveBps: 500,
            desiredMarginCents,
            desiredMarginBps: 1500,
            expectedHoldDays: 45,
            isViable: true,
            maxBidCents: outcome.maxBid,
            totalAtMaxBidCents: outcome.totalAtMaxBid,
            marginAtMaxBidCents: outcome.marginAtMaxBid,
            fixedAt,
          },
          select: { id: true },
        });

        await tx.result.create({
          data: {
            ownerId,
            lotId: lot.id,
            revision: 1,
            outcome: "sold",
            personalOutcome: "won",
            finalBidCents: item.finalBid,
            eventAt: daysAgo(item.boughtDaysAgo),
            analysisId: analysis.id,
            analysisTiming: "prior",
            priorDeclared: true,
            source: "manual",
          },
        });

        await tx.lotPostAuction.create({
          data: {
            ownerId,
            lotId: lot.id,
            status: "sold",
            paymentDueAt: daysAgo(item.boughtDaysAgo - 2),
            paidAt: daysAgo(item.boughtDaysAgo - 1),
            pickedUpAt: daysAgo(item.boughtDaysAgo - 4),
            docReceivedAt: daysAgo(item.boughtDaysAgo - 12),
            listedAt: daysAgo(item.soldDaysAgo + 15),
            soldAt: daysAgo(item.soldDaysAgo),
            salePriceCents: item.salePrice,
          },
        });

        await tx.lotExpense.createMany({
          data: [
            {
              ownerId,
              lotId: lot.id,
              category: "auction_commission",
              description: "Comissão 5% leiloeiro",
              amountCents: Math.round(item.finalBid * 0.05),
              incurredAt: daysAgo(item.boughtDaysAgo - 1),
            },
            {
              ownerId,
              lotId: lot.id,
              category: "auction_fees",
              description: "Taxa administrativa do pátio",
              amountCents: 125_000,
              incurredAt: daysAgo(item.boughtDaysAgo - 1),
            },
            {
              ownerId,
              lotId: lot.id,
              category: "transport",
              description: "Guincho até oficina",
              amountCents: item.transport,
              incurredAt: daysAgo(item.boughtDaysAgo - 4),
            },
            {
              ownerId,
              lotId: lot.id,
              category: "repair",
              description: "Funilaria, pintura e revisão",
              amountCents: item.realRepair,
              incurredAt: daysAgo(item.boughtDaysAgo - 10),
            },
            {
              ownerId,
              lotId: lot.id,
              category: "documentation",
              description: "Despachante e transferência",
              amountCents: item.realDoc,
              incurredAt: daysAgo(item.boughtDaysAgo - 12),
            },
            {
              ownerId,
              lotId: lot.id,
              category: "selling",
              description: "Anúncio e higienização",
              amountCents: 110_000,
              incurredAt: daysAgo(item.soldDaysAgo + 10),
            },
          ],
        });
      }

      // 2 lotes ativos em pós-arremate (em oficina e anunciado) para mostrar estoque vivo na Carteira.
      const activePortfolio = [
        {
          lotNumber: "106",
          brand: "Honda",
          model: "HR-V",
          version: "1.8 EXL",
          year: 2021,
          km: 48_000,
          bid: 6_200_000,
          status: "in_repair" as const,
        },
        {
          lotNumber: "107",
          brand: "Jeep",
          model: "Compass",
          version: "1.3 T270 Longitude",
          year: 2022,
          km: 39_000,
          bid: 8_100_000,
          status: "listed" as const,
        },
      ];

      for (const item of activePortfolio) {
        const lot = await tx.lot.create({
          data: {
            ownerId,
            auctionId: pastAuction.id,
            lotNumber: item.lotNumber,
            brand: item.brand,
            model: item.model,
            vehicleVersion: item.version,
            modelYear: item.year,
            mileageKm: item.km,
            currentBidCents: item.bid,
            isFollowed: false,
          },
          select: { id: true },
        });
        await tx.result.create({
          data: {
            ownerId,
            lotId: lot.id,
            revision: 1,
            outcome: "sold",
            personalOutcome: "won",
            finalBidCents: item.bid,
            eventAt: daysAgo(12),
            analysisTiming: "unknown",
            source: "manual",
          },
        });
        await tx.lotPostAuction.create({
          data: {
            ownerId,
            lotId: lot.id,
            status: item.status,
            paidAt: daysAgo(11),
            pickedUpAt: daysAgo(8),
          },
        });
        await tx.lotExpense.create({
          data: {
            ownerId,
            lotId: lot.id,
            category: "auction_commission",
            description: "Comissão 5% leiloeiro",
            amountCents: Math.round(item.bid * 0.05),
            incurredAt: daysAgo(11),
          },
        });
      }

      // 1 lote acompanhado com análise fixada, edital auditado e checklist de diligência (ótimo para Dossiê PDF).
      const fullDiligence = emptyDiligenceChecklist();
      fullDiligence.items.notice_read = true;
      fullDiligence.items.restrictions_checked = true;
      fullDiligence.items.condition_assessed = true;
      fullDiligence.items.inspection_done = true;
      fullDiligence.items.capital_ready = true;
      fullDiligence.updatedAt = now.toISOString();

      const followedFixed = await tx.lot.create({
        data: {
          ownerId,
          auctionId: openAuction.id,
          lotNumber: "201",
          brand: "Volkswagen",
          model: "T-Cross",
          vehicleVersion: "1.0 200 TSI Comfortline",
          modelYear: 2023,
          manufactureYear: 2022,
          mileageKm: 29_000,
          currentBidCents: 6_100_000,
          currentBidObservedAt: now,
          isFollowed: true,
          noticeAudit,
          diligenceChecklist: fullDiligence,
        },
        select: { id: true },
      });

      const tcrossReserve = applyRate(cents(10_200_000), bps(500));
      const tcrossMargin = applyRate(cents(10_200_000), bps(1500));
      const tcrossOutcome = calculateMaxBid({
        marketValue: cents(10_200_000),
        repairCost: cents(300_000),
        documentationCost: cents(180_000),
        transportCost: cents(100_000),
        tiresCost: cents(0),
        serviceCost: cents(90_000),
        otherFees: cents(125_000),
        debtsCost: cents(50_000),
        sellingCost: cents(120_000),
        taxCost: cents(140_000),
        commissionMode: "percentage",
        commissionFixed: null,
        commissionRateBps: bps(500),
        riskReserve: tcrossReserve,
        riskReserveRateBps: bps(500),
        desiredMargin: tcrossMargin,
        desiredMarginRateBps: bps(1500),
      });
      if (tcrossOutcome.kind === "viable") {
        await tx.analysis.create({
          data: {
            ownerId,
            lotId: followedFixed.id,
            version: 1,
            status: "fixed",
            formulaVersion: FORMULA_VERSION,
            marketValueCents: 10_200_000,
            repairCostCents: 300_000,
            documentationCostCents: 180_000,
            transportCostCents: 100_000,
            tiresCostCents: 0,
            serviceCostCents: 90_000,
            otherFeesCents: 125_000,
            debtsCostCents: 50_000,
            sellingCostCents: 120_000,
            taxCostCents: 140_000,
            commissionMode: "percentage",
            commissionRateBps: 500,
            riskReserveCents: tcrossReserve,
            riskReserveBps: 500,
            desiredMarginCents: tcrossMargin,
            desiredMarginBps: 1500,
            expectedHoldDays: 40,
            isViable: true,
            maxBidCents: tcrossOutcome.maxBid,
            totalAtMaxBidCents: tcrossOutcome.totalAtMaxBid,
            marginAtMaxBidCents: tcrossOutcome.marginAtMaxBid,
            fixedAt: daysAgo(1),
            notes: "Unidade de frota corporativa com histórico de revisões em concessionária.",
          },
        });
      }

      // 1 lote em rascunho para aparecer nas pendências do Dashboard.
      const draftLot = await tx.lot.create({
        data: {
          ownerId,
          auctionId: openAuction.id,
          lotNumber: "202",
          brand: "Fiat",
          model: "Pulse",
          vehicleVersion: "1.0 Turbo Audace",
          modelYear: 2023,
          mileageKm: 34_000,
          currentBidCents: 5_400_000,
          isFollowed: true,
          noticeAudit,
        },
        select: { id: true },
      });
      await tx.analysis.create({
        data: {
          ownerId,
          lotId: draftLot.id,
          version: 1,
          status: "draft",
          formulaVersion: FORMULA_VERSION,
          marketValueCents: 9_100_000,
          repairCostCents: 250_000,
          documentationCostCents: 180_000,
          commissionMode: "percentage",
          commissionRateBps: 500,
          riskReserveBps: 500,
          desiredMarginBps: 1500,
        },
      });

      await tx.watch.createMany({
        data: [
          {
            ownerId,
            name: `${DEMO_PREFIX}Onix 2020+ até 70% FIPE`,
            search: "ONIX",
            yearFrom: 2020,
            maxMarketPct: 70,
            radiusKm: 300,
            condition: "sem-monta",
          },
          {
            ownerId,
            name: `${DEMO_PREFIX}SUVs seminovos até 100 mil km`,
            search: "T-CROSS",
            yearFrom: 2021,
            maxMileageKm: 100_000,
            radiusKm: 300,
            condition: "sem-monta",
          },
        ],
      });
    },
    { timeout: 30_000 },
  );

  process.stdout.write(
    `Seed demo concluído para ownerId=${ownerId}: 2 leilões, 9 lotes (5 vendidos p/ Carteira + Calibração 2.0, 2 em estoque, 1 fixado com dossiê, 1 rascunho) e 2 monitores.\n`,
  );
}

runCli(main);
