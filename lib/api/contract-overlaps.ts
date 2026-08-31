import { db } from "@/db/drizzle";
import { salesInvoicesRawTable, salesInvoicesDerivedTable } from "@/db/schema";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import {
  CommonFilterParams,
  getRawCommonConditions,
  getDerivedCommonConditions,
} from "./utils";

export interface DailyInvoice {
  date: string;
  qty: number;
}

export interface OverlapContractInfo {
  contractNo: string;
  contractDate: string | null;
  startDate: string;
  completionDate: string;
  totalQty: number;
  totalAmount: number;
  avgPrice: number; // Unit price (₹/MT)
  invoiceCount: number;
  dailyInvoices: DailyInvoice[];
}

export interface OverlapInstance {
  prevContract: OverlapContractInfo;
  subsequentContract: OverlapContractInfo;
  overlapDays: number;
  isLowerPrice: boolean; // True if subsequent contract unit price < previous contract unit price
  priceDiff: number; // Difference: prevContract.avgPrice - subsequentContract.avgPrice
  priceDiffPct: number; // Percentage discount
}

export type OverlapGroupBy = "consignee" | "recipient";

export interface ContractOverlapSummary {
  groupBy: OverlapGroupBy;
  entityName: string;
  entityCity: string;
  entityRegion: string;
  totalContracts: number;
  overlapCount: number;
  lowerPriceOverlapCount: number; // Count of overlaps where subsequent contract has lower price
  totalQty: number;
  overlappingInstances: OverlapInstance[];
  allContracts: OverlapContractInfo[];
}

export async function getContractOverlaps(
  filters: Omit<CommonFilterParams, "period"> & {
    plant?: string;
    groupBy?: OverlapGroupBy;
  },
): Promise<ContractOverlapSummary[]> {
  const groupByMode = filters.groupBy || "consignee";
  const rawConditions = getRawCommonConditions(filters);

  if (filters.plant && filters.plant !== "all") {
    rawConditions.push(
      eq(salesInvoicesRawTable.plant, parseInt(filters.plant)),
    );
  }

  const filteredRawSq = db
    .select()
    .from(salesInvoicesRawTable)
    .where(and(...rawConditions, isNotNull(salesInvoicesRawTable.contractNo)))
    .as("filtered_raw");

  const isCategoryFilter = filters.product?.startsWith("C:");
  const qtyCol = isCategoryFilter
    ? salesInvoicesDerivedTable.normQty
    : filteredRawSq.qty;

  const nameCol =
    groupByMode === "recipient"
      ? filteredRawSq.recipientName
      : filteredRawSq.consigneeName;
  const cityCol =
    groupByMode === "recipient"
      ? filteredRawSq.recipientCity
      : filteredRawSq.consigneeCity;
  const regionCol =
    groupByMode === "recipient"
      ? filteredRawSq.placeOfSupply
      : filteredRawSq.consigneeRegion;

  const dailyInvSq = db
    .select({
      entityName: nameCol,
      entityCity: cityCol,
      entityRegion: regionCol,
      contractNo: sql<string>`${filteredRawSq.contractNo}::text`.as(
        "contract_no",
      ),
      contractDate: filteredRawSq.contractDate,
      invDate: filteredRawSq.invDate,
      qty: sql<number>`sum(${qtyCol})`.mapWith(Number).as("qty"),
      amount: sql<number>`sum(${filteredRawSq.basicAmount})`
        .mapWith(Number)
        .as("amount"),
      invoiceCount: sql<number>`count(*)`.mapWith(Number).as("invoice_count"),
    })
    .from(filteredRawSq)
    .leftJoin(
      salesInvoicesDerivedTable,
      eq(filteredRawSq.id, salesInvoicesDerivedTable.rawId),
    )
    .where(and(...getDerivedCommonConditions(filters)))
    .groupBy(
      nameCol,
      cityCol,
      regionCol,
      filteredRawSq.contractNo,
      filteredRawSq.contractDate,
      filteredRawSq.invDate,
    )
    .as("daily_inv_sq");

  const rows = await db
    .select({
      entityName: dailyInvSq.entityName,
      entityCity: dailyInvSq.entityCity,
      entityRegion: dailyInvSq.entityRegion,
      contractNo: dailyInvSq.contractNo,
      contractDate: dailyInvSq.contractDate,
      startDate: sql<string>`min(${dailyInvSq.invDate})`,
      completionDate: sql<string>`max(${dailyInvSq.invDate})`,
      totalQty: sql<number>`sum(${dailyInvSq.qty})`.mapWith(Number),
      totalAmount: sql<number>`sum(${dailyInvSq.amount})`.mapWith(Number),
      invoiceCount: sql<number>`sum(${dailyInvSq.invoiceCount})`.mapWith(
        Number,
      ),
      dailyInvoices: sql<
        Array<{ date: string; qty: number }>
      >`json_agg(json_build_object('date', ${dailyInvSq.invDate}, 'qty', ${dailyInvSq.qty}) ORDER BY ${dailyInvSq.invDate} ASC)`,
    })
    .from(dailyInvSq)
    .groupBy(
      dailyInvSq.entityName,
      dailyInvSq.entityCity,
      dailyInvSq.entityRegion,
      dailyInvSq.contractNo,
      dailyInvSq.contractDate,
    )
    .orderBy(dailyInvSq.entityName, dailyInvSq.contractNo);

  const entityMap = new Map<
    string,
    {
      entityName: string;
      entityCity: string;
      entityRegion: string;
      contractsMap: Map<string, OverlapContractInfo>;
    }
  >();

  for (const row of rows) {
    let cObj = entityMap.get(row.entityName);
    if (!cObj) {
      cObj = {
        entityName: row.entityName,
        entityCity: row.entityCity,
        entityRegion: row.entityRegion,
        contractsMap: new Map(),
      };
      entityMap.set(row.entityName, cObj);
    }

    const rawDaily =
      typeof row.dailyInvoices === "string"
        ? JSON.parse(row.dailyInvoices)
        : row.dailyInvoices || [];

    const dailyInvoices: DailyInvoice[] = Array.isArray(rawDaily)
      ? rawDaily.map((d: any) => ({
          date: String(d.date),
          qty: Number(d.qty),
        }))
      : [];

    const contract: OverlapContractInfo = {
      contractNo: row.contractNo,
      contractDate: row.contractDate,
      startDate: row.startDate,
      completionDate: row.completionDate,
      totalQty: row.totalQty,
      totalAmount: row.totalAmount,
      avgPrice: row.totalQty > 0 ? row.totalAmount / row.totalQty : 0,
      invoiceCount: Number(row.invoiceCount),
      dailyInvoices,
    };

    cObj.contractsMap.set(row.contractNo, contract);
  }

  const result: ContractOverlapSummary[] = [];

  for (const cObj of entityMap.values()) {
    const rawContracts = Array.from(cObj.contractsMap.values());
    const contractsList: OverlapContractInfo[] = rawContracts
      .map((c) => ({
        ...c,
        avgPrice: c.totalQty > 0 ? c.totalAmount / c.totalQty : 0,
      }))
      .sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) ||
          (a.contractDate || "").localeCompare(b.contractDate || "") ||
          a.contractNo.localeCompare(b.contractNo),
      );

    const overlappingInstances: OverlapInstance[] = [];
    let lowerPriceOverlapCount = 0;

    for (let i = 0; i < contractsList.length; i++) {
      const prev = contractsList[i];
      const prevEnd = new Date(prev.completionDate).getTime();

      for (let j = i + 1; j < contractsList.length; j++) {
        const next = contractsList[j];
        const nextStart = new Date(next.startDate).getTime();

        // Strict overlap only: subsequent contract start date is STRICTLY BEFORE previous contract completion date
        if (next.startDate < prev.completionDate) {
          const overlapMs = Math.max(0, prevEnd - nextStart);
          const overlapDays = Math.floor(overlapMs / (1000 * 60 * 60 * 24));

          const priceDiff = prev.avgPrice - next.avgPrice;
          const priceDiffPct =
            prev.avgPrice > 0 ? (priceDiff / prev.avgPrice) * 100 : 0;
          const isLowerPrice = priceDiffPct >= 0.5; // Overlap is flagged only if price difference is 0.5% or more

          if (isLowerPrice) {
            lowerPriceOverlapCount++;
          }

          overlappingInstances.push({
            prevContract: prev,
            subsequentContract: next,
            overlapDays,
            isLowerPrice,
            priceDiff,
            priceDiffPct,
          });
        }
      }
    }

    const totalQty = contractsList.reduce((sum, c) => sum + c.totalQty, 0);

    result.push({
      groupBy: groupByMode,
      entityName: cObj.entityName,
      entityCity: cObj.entityCity,
      entityRegion: cObj.entityRegion,
      totalContracts: contractsList.length,
      overlapCount: overlappingInstances.length,
      lowerPriceOverlapCount,
      totalQty,
      overlappingInstances,
      allContracts: contractsList,
    });
  }

  // Sort in descending order of lowerPriceOverlapCount, then overlapCount, then totalContracts
  result.sort(
    (a, b) =>
      b.lowerPriceOverlapCount - a.lowerPriceOverlapCount ||
      b.overlapCount - a.overlapCount ||
      b.totalContracts - a.totalContracts,
  );

  return result;
}

export interface RecipientContractConsigneeInfo {
  consigneeName: string;
  consigneeCity: string;
  consigneeRegion: string;
  totalQty: number;
  avgPrice: number;
}

export type RecipientContractsMap = Record<
  string,
  RecipientContractConsigneeInfo[]
>;

export async function getRecipientContractsWithConsignees(
  recipientName: string,
  filters?: Omit<CommonFilterParams, "period"> & { plant?: string },
): Promise<RecipientContractsMap> {
  const rawConditions = getRawCommonConditions(filters || {});
  rawConditions.push(eq(salesInvoicesRawTable.recipientName, recipientName));

  if (filters?.plant && filters.plant !== "all") {
    rawConditions.push(
      eq(salesInvoicesRawTable.plant, parseInt(filters.plant)),
    );
  }

  const filteredRawSq = db
    .select()
    .from(salesInvoicesRawTable)
    .where(and(...rawConditions, isNotNull(salesInvoicesRawTable.contractNo)))
    .as("filtered_raw");

  const isCategoryFilter = filters?.product?.startsWith("C:");
  const qtyCol = isCategoryFilter
    ? salesInvoicesDerivedTable.normQty
    : filteredRawSq.qty;

  const rows = await db
    .select({
      contractNo: sql<string>`${filteredRawSq.contractNo}::text`,
      consigneeName: filteredRawSq.consigneeName,
      consigneeCity: filteredRawSq.consigneeCity,
      consigneeRegion: filteredRawSq.consigneeRegion,
      qty: sql<number>`sum(${qtyCol})`.mapWith(Number),
      amount: sql<number>`sum(${filteredRawSq.basicAmount})`.mapWith(Number),
    })
    .from(filteredRawSq)
    .leftJoin(
      salesInvoicesDerivedTable,
      eq(filteredRawSq.id, salesInvoicesDerivedTable.rawId),
    )
    .where(and(...getDerivedCommonConditions(filters || {})))
    .groupBy(
      filteredRawSq.contractNo,
      filteredRawSq.consigneeName,
      filteredRawSq.consigneeCity,
      filteredRawSq.consigneeRegion,
    )
    .orderBy(filteredRawSq.contractNo);

  const contractsMap = new Map<
    string,
    Map<
      string,
      {
        consigneeName: string;
        consigneeCity: string;
        consigneeRegion: string;
        qty: number;
        amount: number;
      }
    >
  >();

  for (const row of rows) {
    let consigneesMap = contractsMap.get(row.contractNo);
    if (!consigneesMap) {
      consigneesMap = new Map();
      contractsMap.set(row.contractNo, consigneesMap);
    }

    let cObj = consigneesMap.get(row.consigneeName);
    if (!cObj) {
      cObj = {
        consigneeName: row.consigneeName,
        consigneeCity: row.consigneeCity,
        consigneeRegion: row.consigneeRegion,
        qty: 0,
        amount: 0,
      };
      consigneesMap.set(row.consigneeName, cObj);
    }
    cObj.qty += row.qty;
    cObj.amount += row.amount;
  }

  const result: RecipientContractsMap = {};

  for (const [contractNo, consigneesMap] of contractsMap.entries()) {
    const consignees: RecipientContractConsigneeInfo[] = Array.from(
      consigneesMap.values(),
    )
      .map((c) => ({
        consigneeName: c.consigneeName,
        consigneeCity: c.consigneeCity,
        consigneeRegion: c.consigneeRegion,
        totalQty: c.qty,
        avgPrice: c.qty > 0 ? c.amount / c.qty : 0,
      }))
      .sort((a, b) => b.totalQty - a.totalQty);

    result[contractNo] = consignees;
  }

  return result;
}
