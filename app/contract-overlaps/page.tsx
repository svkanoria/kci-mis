import { getContractOverlaps } from "@/lib/api";
import { extractFilterParams } from "../_utils/filter";
import { ExtendedFilter } from "./extendedFilter";
import { DataGrid } from "./dataGrid";
import { Suspense } from "react";
import { HeaderTitleUpdater } from "../_components/headerTitleUpdater";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolvedSearchParams = await searchParams;
  const { from, to, product } = extractFilterParams(resolvedSearchParams, {
    product: "C:Formaldehyde",
  });

  const plant =
    typeof resolvedSearchParams.plant === "string"
      ? resolvedSearchParams.plant
      : "all";

  const groupBy =
    resolvedSearchParams.groupBy === "recipient" ? "recipient" : "consignee";

  const dataPromise = getContractOverlaps({
    from,
    to,
    product,
    plant,
    groupBy,
  });

  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <HeaderTitleUpdater title="Sales Contract Overlaps" />
      <ExtendedFilter
        initialFrom={from}
        initialTo={to}
        initialProduct={product}
        initialPlant={plant}
        initialGroupBy={groupBy}
        hidePeriod
        key={`${from}-${to}-${product}-${plant}-${groupBy}`}
      />
      <Suspense
        fallback={
          <div className="p-8 text-center text-muted-foreground animate-pulse">
            Loading sales contract overlap data...
          </div>
        }
      >
        <DataGrid
          queryResult={dataPromise}
          groupBy={groupBy}
          product={product}
          plant={plant}
          key={`${from}-${to}-${product}-${plant}-${groupBy}`}
        />
      </Suspense>
    </div>
  );
}
