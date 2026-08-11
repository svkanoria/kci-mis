"use server";

import {
  getRecipientContractsWithConsignees,
  RecipientContractsMap,
} from "@/lib/api";
import { CommonFilterParams } from "@/lib/api/utils";

export async function getRecipientContractsWithConsigneesAction(
  recipientName: string,
  filters?: Omit<CommonFilterParams, "period"> & { plant?: string },
): Promise<RecipientContractsMap> {
  return await getRecipientContractsWithConsignees(recipientName, filters);
}
