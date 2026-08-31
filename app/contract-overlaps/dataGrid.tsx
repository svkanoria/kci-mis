"use client";

import React, { use, useState, useMemo, useEffect } from "react";
import { ModuleRegistry, SortChangedEvent } from "ag-grid-community";
import {
  AllEnterpriseModule,
  LicenseManager,
  ColDef,
  GridApi,
} from "ag-grid-enterprise";
import { AgGridReact } from "ag-grid-react";
import {
  ContractOverlapSummary,
  OverlapGroupBy,
  RecipientContractsMap,
  OverlapInstance,
} from "@/lib/api/contract-overlaps";
import { getRecipientContractsWithConsigneesAction } from "./actions";
import { formatIndianNumber } from "@/lib/utils/format";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertTriangle,
  FileText,
  ChartNoAxesGantt,
  MapPin,
} from "lucide-react";
import { addDays, format, differenceInDays, parseISO, isValid } from "date-fns";

// Register License Key with LicenseManager
LicenseManager.setLicenseKey(process.env.NEXT_PUBLIC_AG_GRID_LICENSE || "");

ModuleRegistry.registerModules([AllEnterpriseModule]);

const lsKey = (key: string) => `contract-overlaps-${key}`;
const GRID_SORT_KEY = lsKey("sort");

function getContractDurationDays(
  contractDate?: string | null,
  completionDate?: string | null,
): string {
  if (!contractDate || !completionDate) return "N/A";
  const start = parseISO(contractDate);
  const end = parseISO(completionDate);
  if (!isValid(start) || !isValid(end)) return "N/A";
  const days = differenceInDays(end, start);
  return days >= 0 ? `${days} days` : "N/A";
}

interface DataGridProps {
  queryResult: Promise<ContractOverlapSummary[]>;
  groupBy?: OverlapGroupBy;
  product?: string;
  plant?: string;
}

export function DataGrid({
  queryResult,
  groupBy = "consignee",
  product,
  plant,
}: DataGridProps) {
  const data = use(queryResult);
  const effectiveGroupBy = data[0]?.groupBy || groupBy;
  const isRecipient = effectiveGroupBy === "recipient";
  const entityLabel = isRecipient ? "Recipient" : "Consignee";

  const [gridApi, setGridApi] = useState<GridApi | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "overlaps" | "flagged">(
    "all",
  );
  const [selectedSummary, setSelectedSummary] =
    useState<ContractOverlapSummary | null>(null);
  const [isSheetFullyOpened, setIsSheetFullyOpened] = useState(false);
  const PAGE_SIZE = 50;
  const [currentPage, setCurrentPage] = useState(1);

  const [recipientContractsMap, setRecipientContractsMap] =
    useState<RecipientContractsMap | null>(null);
  const [loadingConsignees, setLoadingConsignees] = useState(false);
  const [instanceSortOrder, setInstanceSortOrder] = useState<
    "dateAsc" | "dateDesc" | "overlapDaysDesc"
  >("dateAsc");

  const handleSelectSummary = (summary: ContractOverlapSummary | null) => {
    setIsSheetFullyOpened(false);
    setSelectedSummary(summary);
  };

  const sortedInstances = useMemo(() => {
    if (!selectedSummary) return [];
    const instances = [...selectedSummary.overlappingInstances];
    switch (instanceSortOrder) {
      case "dateAsc":
        return instances.sort(
          (a, b) =>
            a.prevContract.startDate.localeCompare(b.prevContract.startDate) ||
            a.subsequentContract.startDate.localeCompare(
              b.subsequentContract.startDate,
            ),
        );
      case "dateDesc":
        return instances.sort(
          (a, b) =>
            b.prevContract.startDate.localeCompare(a.prevContract.startDate) ||
            b.subsequentContract.startDate.localeCompare(
              a.subsequentContract.startDate,
            ),
        );
      case "overlapDaysDesc":
        return instances.sort((a, b) => b.overlapDays - a.overlapDays);
      default:
        return instances;
    }
  }, [selectedSummary, instanceSortOrder]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedSummary, instanceSortOrder]);

  const totalPages = Math.max(1, Math.ceil(sortedInstances.length / PAGE_SIZE));

  const paginatedInstances = useMemo(() => {
    const startIdx = (currentPage - 1) * PAGE_SIZE;
    return sortedInstances.slice(startIdx, startIdx + PAGE_SIZE);
  }, [sortedInstances, currentPage]);

  useEffect(() => {
    if (!selectedSummary || !isRecipient || !isSheetFullyOpened) {
      setRecipientContractsMap(null);
      return;
    }

    let isMounted = true;
    setLoadingConsignees(true);

    getRecipientContractsWithConsigneesAction(selectedSummary.entityName, {
      product,
      plant,
    })
      .then((map) => {
        if (isMounted) {
          setRecipientContractsMap(map);
          setLoadingConsignees(false);
        }
      })
      .catch((err) => {
        console.error("Failed to load recipient consignees:", err);
        if (isMounted) {
          setLoadingConsignees(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [selectedSummary, isRecipient, isSheetFullyOpened, product, plant]);

  // Filtered dataset based on search term & filter mode
  const filteredData = useMemo(() => {
    return data.filter((item) => {
      if (filterMode === "overlaps" && item.overlapCount === 0) return false;
      if (filterMode === "flagged" && item.lowerPriceOverlapCount === 0)
        return false;

      if (!searchTerm.trim()) return true;

      const term = searchTerm.toLowerCase();
      return (
        item.entityName.toLowerCase().includes(term) ||
        item.entityCity.toLowerCase().includes(term) ||
        item.entityRegion.toLowerCase().includes(term)
      );
    });
  }, [data, searchTerm, filterMode]);

  // Aggregate Metrics for filter toolbar buttons
  const metrics = useMemo(() => {
    const consigneesWithOverlaps = data.filter(
      (c) => c.overlapCount > 0,
    ).length;
    const consigneesWithFlaggedOverlaps = data.filter(
      (c) => c.lowerPriceOverlapCount > 0,
    ).length;

    return {
      consigneesWithOverlaps,
      consigneesWithFlaggedOverlaps,
    };
  }, [data]);

  const onGridReady = (params: import("ag-grid-community").GridReadyEvent) => {
    setGridApi(params.api);
    const savedSort = localStorage.getItem(GRID_SORT_KEY);
    if (savedSort) {
      params.api.applyColumnState({
        state: JSON.parse(savedSort),
        defaultState: { sort: null },
      });
    }
  };

  const onSortChanged = (params: SortChangedEvent) => {
    const sortState = params.api.getColumnState().filter((s) => s.sort != null);
    localStorage.setItem(GRID_SORT_KEY, JSON.stringify(sortState));
  };

  const defaultColDef = useMemo<ColDef>(() => {
    return {
      suppressHeaderMenuButton: true,
      wrapHeaderText: true,
      sortable: true,
      resizable: true,
    };
  }, []);

  const colDefs = useMemo<ColDef<ContractOverlapSummary>[]>(() => {
    return [
      {
        field: "entityName",
        headerName: `${entityLabel} Name`,
        width: 250,
        filter: "agTextColumnFilter",
        tooltipField: "entityName",
      },
      {
        headerName: "Location",
        width: 180,
        filter: "agTextColumnFilter",
        valueGetter: (params) => {
          if (!params.data) return "";
          return `${params.data.entityCity}, ${params.data.entityRegion}`;
        },
        tooltipValueGetter: (params) => params.value,
      },
      {
        field: "lowerPriceOverlapCount",
        headerName: "Flagged",
        width: 120,
        type: "numericColumn",
        sort: "desc",
        filter: "agNumberColumnFilter",
      },
      {
        field: "overlapCount",
        headerName: "Total Overlaps",
        width: 140,
        type: "numericColumn",
        filter: "agNumberColumnFilter",
      },
      {
        headerName: "% Flagged",
        width: 120,
        type: "numericColumn",
        filter: "agNumberColumnFilter",
        valueGetter: (params) => {
          if (
            !params.data ||
            !params.data.overlapCount ||
            params.data.overlapCount === 0
          ) {
            return 0;
          }
          return (
            (params.data.lowerPriceOverlapCount / params.data.overlapCount) *
            100
          );
        },
        valueFormatter: (params) => {
          if (params.value == null) return "0.0%";
          return `${Number(params.value).toFixed(1)}%`;
        },
      },
      {
        field: "totalContracts",
        headerName: "Contracts",
        width: 110,
        type: "numericColumn",
        filter: "agNumberColumnFilter",
      },
      {
        field: "totalQty",
        headerName: "Total Qty (MT)",
        width: 150,
        type: "numericColumn",
        filter: "agNumberColumnFilter",
        valueFormatter: (params) =>
          params.value != null ? formatIndianNumber(params.value) : "",
      },
      {
        headerName: "Actions",
        width: 100,
        sortable: false,
        filter: false,
        resizable: false,
        suppressHeaderMenuButton: true,
        cellClass: "no-focus-outline flex items-center justify-center",
        cellRenderer: (params: any) => {
          if (!params.data) return null;
          return (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs font-medium mt-0.5"
              onClick={(e) => {
                e.stopPropagation();
                handleSelectSummary(params.data);
              }}
            >
              Analyse
            </Button>
          );
        },
      },
    ];
  }, [entityLabel]);

  return (
    <div className="grow min-h-0 flex flex-col gap-2">
      {/* Toolbar & Search */}
      <div className="flex justify-between items-center gap-4">
        <div className="w-72">
          <Input
            placeholder={`Quick search ${entityLabel.toLowerCase()}s...`}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border p-0.5 bg-background text-xs">
            <button
              className={`px-3 py-1.5 rounded-sm font-medium transition-colors ${
                filterMode === "all"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setFilterMode("all")}
            >
              All ({data.length})
            </button>
            <button
              className={`px-3 py-1.5 rounded-sm font-medium transition-colors ${
                filterMode === "overlaps"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setFilterMode("overlaps")}
            >
              Any Overlaps ({metrics.consigneesWithOverlaps})
            </button>
            <button
              className={`px-3 py-1.5 rounded-sm font-medium transition-colors ${
                filterMode === "flagged"
                  ? "bg-rose-600 text-white shadow-xs"
                  : "text-rose-600 hover:bg-rose-50"
              }`}
              onClick={() => setFilterMode("flagged")}
            >
              Flagged Overlaps Only ({metrics.consigneesWithFlaggedOverlaps})
            </button>
          </div>
        </div>
      </div>

      {/* Consignees AgGrid */}
      <div
        className="grow min-h-0"
        style={
          {
            "--ag-spacing": "4px",
            "--ag-font-size": "12px",
          } as React.CSSProperties
        }
      >
        <AgGridReact
          quickFilterText={searchTerm}
          rowData={filteredData}
          columnDefs={colDefs}
          defaultColDef={defaultColDef}
          headerHeight={45}
          rowHeight={45}
          pagination
          enableBrowserTooltips
          onGridReady={onGridReady}
          onSortChanged={onSortChanged}
          onRowClicked={(params) =>
            params.data && handleSelectSummary(params.data)
          }
        />
      </div>

      {/* Consignee Detail Inspector Drawer */}
      {selectedSummary && (
        <Sheet
          open={!!selectedSummary}
          onOpenChange={(open) => !open && handleSelectSummary(null)}
        >
          <SheetContent
            className="w-full sm:w-[896px] sm:max-w-4xl h-full flex flex-col p-6 overflow-hidden"
            onAnimationEnd={(e) => {
              if (
                e.target === e.currentTarget &&
                e.currentTarget.getAttribute("data-state") === "open"
              ) {
                setIsSheetFullyOpened(true);
              }
            }}
            onOpenAutoFocus={() => {
              const timer = setTimeout(() => {
                setIsSheetFullyOpened(true);
              }, 1000);
              return () => clearTimeout(timer);
            }}
          >
            <SheetHeader className="pb-4 border-b shrink-0">
              <SheetTitle className="text-xl font-bold text-foreground">
                {selectedSummary.entityName}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground mt-1">
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />{" "}
                  {selectedSummary.entityCity}, {selectedSummary.entityRegion}
                </span>
                <span className="flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5" />{" "}
                  {selectedSummary.totalContracts} Total Contracts
                </span>
                <span className="flex items-center gap-1 font-semibold text-rose-600">
                  <AlertTriangle className="w-3.5 h-3.5" />{" "}
                  {selectedSummary.lowerPriceOverlapCount} Flagged Overlaps
                </span>
                <span className="flex items-center gap-1 font-medium text-amber-700">
                  <ChartNoAxesGantt className="w-3.5 h-3.5" />{" "}
                  {selectedSummary.overlapCount} Total Overlaps
                </span>
              </SheetDescription>
            </SheetHeader>

            <div className="mt-4 flex-1 flex flex-col min-h-0">
              <Tabs
                defaultValue="overlaps"
                className="w-full flex-1 flex flex-col min-h-0"
              >
                <TabsList className="w-full justify-start border-b rounded-none bg-transparent p-0 gap-6 shrink-0">
                  <TabsTrigger
                    value="overlaps"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent rounded-none px-1 pb-2 pt-1 font-medium text-sm"
                  >
                    Overlapping Instances (
                    {selectedSummary.overlappingInstances.length})
                  </TabsTrigger>
                  <TabsTrigger
                    value="timeline"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent rounded-none px-1 pb-2 pt-1 font-medium text-sm"
                  >
                    Visual Contract Timeline
                  </TabsTrigger>
                  <TabsTrigger
                    value="allContracts"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent rounded-none px-1 pb-2 pt-1 font-medium text-sm"
                  >
                    All Contracts ({selectedSummary.allContracts.length})
                  </TabsTrigger>
                </TabsList>

                {/* Tab 1: Overlapping Instances */}
                <TabsContent
                  value="overlaps"
                  className="mt-4 flex-1 flex flex-col min-h-0 gap-3"
                >
                  {selectedSummary.overlappingInstances.length === 0 ? (
                    <div className="p-8 text-center text-muted-foreground text-sm border rounded-lg">
                      No overlapping contract instances detected for this{" "}
                      {entityLabel.toLowerCase()}.
                    </div>
                  ) : (
                    <div className="w-full flex-1 flex flex-col min-h-0 gap-3">
                      <div className="shrink-0 flex items-center justify-between px-1 flex-wrap gap-2 pb-2 border-b">
                        <span className="text-xs text-muted-foreground font-medium">
                          Showing{" "}
                          {sortedInstances.length === 0
                            ? "0"
                            : `${(currentPage - 1) * PAGE_SIZE + 1} - ${Math.min(
                                currentPage * PAGE_SIZE,
                                sortedInstances.length,
                              )}`}{" "}
                          of {sortedInstances.length} instances
                        </span>
                        <div className="flex items-center gap-3 text-xs">
                          <div className="flex items-center gap-1.5">
                            <span className="text-muted-foreground font-medium">
                              Sort by:
                            </span>
                            <select
                              value={instanceSortOrder}
                              onChange={(e) =>
                                setInstanceSortOrder(
                                  e.target.value as
                                    | "dateAsc"
                                    | "dateDesc"
                                    | "overlapDaysDesc",
                                )
                              }
                              className="h-7 px-2 text-xs rounded-md border bg-background font-medium focus:outline-none cursor-pointer"
                            >
                              <option value="dateAsc">Date (Ascending)</option>
                              <option value="dateDesc">
                                Date (Descending)
                              </option>
                              <option value="overlapDaysDesc">
                                Overlap Days (Descending)
                              </option>
                            </select>
                          </div>

                          {totalPages > 1 && (
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={currentPage <= 1}
                                onClick={() =>
                                  setCurrentPage((p) => Math.max(1, p - 1))
                                }
                              >
                                Previous
                              </Button>
                              <span className="text-xs font-medium text-muted-foreground">
                                {currentPage} / {totalPages}
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={currentPage >= totalPages}
                                onClick={() =>
                                  setCurrentPage((p) =>
                                    Math.min(totalPages, p + 1),
                                  )
                                }
                              >
                                Next
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Scrollable Instances List */}
                      <div className="flex-1 overflow-y-auto min-h-0 pr-1 space-y-4">
                        {paginatedInstances.map((instance, idx) => {
                          const globalIdx = (currentPage - 1) * PAGE_SIZE + idx;
                          return (
                            <div
                              key={globalIdx}
                              className={`p-4 rounded-lg border shadow-xs flex flex-col gap-3 transition-colors ${
                                instance.isLowerPrice
                                  ? "bg-rose-50/50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800"
                                  : "bg-card hover:border-amber-300"
                              }`}
                            >
                              <div className="flex items-center justify-between border-b pb-2 flex-wrap gap-2">
                                <span className="text-xs font-semibold flex items-center gap-1.5">
                                  {instance.isLowerPrice ? (
                                    <span className="inline-flex items-center gap-1 text-rose-700 font-bold bg-rose-100 dark:bg-rose-900/40 px-2 py-0.5 rounded border border-rose-300">
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      Overlap #{globalIdx + 1}: Lower Price
                                      Contract (-₹
                                      {instance.priceDiff.toFixed(0)}/MT, -
                                      {instance.priceDiffPct.toFixed(1)}%)
                                    </span>
                                  ) : (
                                    <span className="text-amber-700 font-semibold flex items-center gap-1">
                                      <ChartNoAxesGantt className="w-3.5 h-3.5" />
                                      Overlap #{globalIdx + 1}
                                    </span>
                                  )}
                                </span>
                                <span className="text-xs font-medium text-muted-foreground">
                                  {instance.overlapDays} days overlap
                                </span>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                                {/* Previous Contract */}
                                <div className="p-3 rounded bg-amber-500/5 border border-amber-500/20 flex flex-col gap-1.5">
                                  <div className="font-semibold text-amber-800 flex justify-between">
                                    <span>
                                      Previous Contract #
                                      {instance.prevContract.contractNo}
                                    </span>
                                    <span>
                                      {instance.prevContract.invoiceCount}{" "}
                                      invoices
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground">
                                    <span>Contract Date:</span>
                                    <span>
                                      {instance.prevContract.contractDate ||
                                        "N/A"}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-medium">
                                    <span>Start Date (1st inv):</span>
                                    <span>
                                      {instance.prevContract.startDate}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-medium text-rose-700">
                                    <span>Completion Date (last inv):</span>
                                    <span>
                                      {instance.prevContract.completionDate}
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground">
                                    <span>Contract duration:</span>
                                    <span>
                                      {getContractDurationDays(
                                        instance.prevContract.contractDate,
                                        instance.prevContract.completionDate,
                                      )}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-bold text-foreground pt-1.5 border-t">
                                    <span>Unit Price (Basic Rate):</span>
                                    <span className="font-mono text-amber-900 dark:text-amber-300">
                                      ₹
                                      {instance.prevContract.avgPrice.toLocaleString(
                                        undefined,
                                        { maximumFractionDigits: 0 },
                                      )}{" "}
                                      / MT
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground text-[11px]">
                                    <span>Total Qty:</span>
                                    <span className="font-mono">
                                      {instance.prevContract.totalQty.toFixed(
                                        0,
                                      )}{" "}
                                      MT
                                    </span>
                                  </div>
                                  {isRecipient && (
                                    <ConsigneesForContract
                                      contractNo={
                                        instance.prevContract.contractNo
                                      }
                                      recipientContractsMap={
                                        recipientContractsMap
                                      }
                                      loading={loadingConsignees}
                                    />
                                  )}
                                </div>

                                {/* Subsequent Contract */}
                                <div
                                  className={`p-3 rounded border flex flex-col gap-1.5 ${
                                    instance.isLowerPrice
                                      ? "bg-rose-500/10 border-rose-500/30"
                                      : "bg-blue-500/5 border-blue-500/20"
                                  }`}
                                >
                                  <div
                                    className={`font-semibold flex justify-between ${instance.isLowerPrice ? "text-rose-800" : "text-blue-800"}`}
                                  >
                                    <span>
                                      Subsequent Contract #
                                      {instance.subsequentContract.contractNo}
                                    </span>
                                    <span>
                                      {instance.subsequentContract.invoiceCount}{" "}
                                      invoices
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground">
                                    <span>Contract Date:</span>
                                    <span>
                                      {instance.subsequentContract
                                        .contractDate || "N/A"}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-medium text-emerald-700">
                                    <span>Start Date (1st inv):</span>
                                    <span>
                                      {instance.subsequentContract.startDate}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-medium">
                                    <span>Completion Date (last inv):</span>
                                    <span>
                                      {
                                        instance.subsequentContract
                                          .completionDate
                                      }
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground">
                                    <span>Contract duration:</span>
                                    <span>
                                      {getContractDurationDays(
                                        instance.subsequentContract
                                          .contractDate,
                                        instance.subsequentContract
                                          .completionDate,
                                      )}
                                    </span>
                                  </div>
                                  <div className="flex justify-between font-bold text-foreground pt-1.5 border-t">
                                    <span>Unit Price (Basic Rate):</span>
                                    <span
                                      className={`font-mono ${instance.isLowerPrice ? "text-rose-700 font-extrabold" : "text-blue-900"}`}
                                    >
                                      ₹
                                      {instance.subsequentContract.avgPrice.toLocaleString(
                                        undefined,
                                        { maximumFractionDigits: 0 },
                                      )}{" "}
                                      / MT
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-muted-foreground text-[11px]">
                                    <span>Total Qty:</span>
                                    <span className="font-mono">
                                      {instance.subsequentContract.totalQty.toFixed(
                                        0,
                                      )}{" "}
                                      MT
                                    </span>
                                  </div>
                                  {isRecipient && (
                                    <ConsigneesForContract
                                      contractNo={
                                        instance.subsequentContract.contractNo
                                      }
                                      recipientContractsMap={
                                        recipientContractsMap
                                      }
                                      loading={loadingConsignees}
                                    />
                                  )}
                                </div>
                              </div>
                              {/* Day-by-Day Invoicing Timeline */}
                              <OverlapInstanceTimeline instance={instance} />
                            </div>
                          );
                        })}
                      </div>

                      {/* Bottom Pagination Controls */}
                      {totalPages > 1 && (
                        <div className="shrink-0 flex items-center justify-between pt-2 border-t px-1">
                          <span className="text-xs text-muted-foreground">
                            Page {currentPage} of {totalPages} (
                            {sortedInstances.length} total instances)
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-3 text-xs"
                              disabled={currentPage <= 1}
                              onClick={() =>
                                setCurrentPage((p) => Math.max(1, p - 1))
                              }
                            >
                              Previous
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-3 text-xs"
                              disabled={currentPage >= totalPages}
                              onClick={() =>
                                setCurrentPage((p) =>
                                  Math.min(totalPages, p + 1),
                                )
                              }
                            >
                              Next
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </TabsContent>

                {/* Tab 2: Visual Timeline */}
                <TabsContent
                  value="timeline"
                  className="mt-4 flex-1 flex flex-col min-h-0"
                >
                  <VisualTimeline summary={selectedSummary} />
                </TabsContent>

                {/* Tab 3: All Contracts */}
                <TabsContent
                  value="allContracts"
                  className="mt-4 flex-1 overflow-y-auto min-h-0"
                >
                  <div className="border rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/50 font-semibold text-muted-foreground">
                          <th className="py-2.5 px-3">Contract No.</th>
                          <th className="py-2.5 px-3">Contract Date</th>
                          <th className="py-2.5 px-3">Start Date</th>
                          <th className="py-2.5 px-3">Completion Date</th>
                          <th className="py-2.5 px-3 text-right">
                            Unit Price (₹/MT)
                          </th>
                          <th className="py-2.5 px-3 text-center">Invoices</th>
                          <th className="py-2.5 px-3 text-right">
                            Total Qty (MT)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {selectedSummary.allContracts.map((c) => (
                          <tr key={c.contractNo} className="hover:bg-muted/30">
                            <td className="py-2.5 px-3 font-mono font-medium text-foreground">
                              #{c.contractNo}
                            </td>
                            <td className="py-2.5 px-3 text-muted-foreground">
                              {c.contractDate || "-"}
                            </td>
                            <td className="py-2.5 px-3 font-medium">
                              {c.startDate}
                            </td>
                            <td className="py-2.5 px-3 font-medium">
                              {c.completionDate}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold">
                              ₹
                              {c.avgPrice.toLocaleString(undefined, {
                                maximumFractionDigits: 0,
                              })}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono">
                              {c.invoiceCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              {c.totalQty.toFixed(0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

// Visual Timeline component to illustrate contract durations and overlaps
function VisualTimeline({ summary }: { summary: ContractOverlapSummary }) {
  const contracts = summary.allContracts;

  if (contracts.length === 0) return null;

  // Determine full time range
  const dates = contracts.flatMap((c) => [
    new Date(c.startDate).getTime(),
    new Date(c.completionDate).getTime(),
  ]);
  const minTime = Math.min(...dates);
  const maxTime = Math.max(...dates);
  const totalDuration = Math.max(1, maxTime - minTime);

  // Identify contract IDs involved in lower price vs normal overlaps
  const suspiciousContractNos = new Set<string>();
  const overlapContractNos = new Set<string>();

  summary.overlappingInstances.forEach((inst) => {
    if (inst.isLowerPrice) {
      suspiciousContractNos.add(inst.prevContract.contractNo);
      suspiciousContractNos.add(inst.subsequentContract.contractNo);
    } else {
      overlapContractNos.add(inst.prevContract.contractNo);
      overlapContractNos.add(inst.subsequentContract.contractNo);
    }
  });

  return (
    <div className="border rounded-xl p-4 bg-background flex flex-col gap-3 flex-1 min-h-0 h-full">
      <div className="flex items-center justify-between text-xs text-muted-foreground border-b pb-2 shrink-0">
        <span>
          Earliest Start: <strong>{contracts[0].startDate}</strong>
        </span>
        <span>
          Latest Completion:{" "}
          <strong>{contracts[contracts.length - 1].completionDate}</strong>
        </span>
      </div>

      <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto pr-1">
        {contracts.map((contract) => {
          const startTime = new Date(contract.startDate).getTime();
          const endTime = new Date(contract.completionDate).getTime();

          const leftPct = Math.max(
            0,
            Math.min(100, ((startTime - minTime) / totalDuration) * 100),
          );
          const widthPct = Math.max(
            2,
            Math.min(
              100 - leftPct,
              ((endTime - startTime || 1000 * 60 * 60 * 24) / totalDuration) *
                100,
            ),
          );

          const isSuspicious = suspiciousContractNos.has(contract.contractNo);
          const isOverlapping = overlapContractNos.has(contract.contractNo);

          return (
            <div
              key={contract.contractNo}
              className="flex flex-col gap-1 text-xs p-2 rounded-lg border bg-muted/20 hover:bg-muted/40 transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] gap-2 flex-wrap sm:flex-nowrap">
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold text-foreground text-xs">
                    #{contract.contractNo}
                  </span>
                  {isSuspicious ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                      Flagged
                    </span>
                  ) : isOverlapping ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-800">
                      Overlapping
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0 ml-auto font-mono text-[11px]">
                  <span
                    className="bg-background border px-2 py-0.5 rounded text-muted-foreground w-44 text-center"
                    title="Duration"
                  >
                    {contract.startDate} → {contract.completionDate}
                  </span>
                  <span
                    className="bg-background border px-2 py-0.5 rounded font-semibold text-foreground w-28 text-right"
                    title="Unit Price"
                  >
                    ₹
                    {contract.avgPrice.toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}{" "}
                    / MT
                  </span>
                  <span
                    className="bg-background border px-2 py-0.5 rounded text-muted-foreground w-20 text-right"
                    title="Total Quantity"
                  >
                    {contract.totalQty.toFixed(0)} MT
                  </span>
                </div>
              </div>

              <div className="w-full bg-muted/60 h-5 rounded relative overflow-hidden flex items-center">
                <div
                  className={`h-full rounded transition-all flex items-center px-2 text-[10px] font-bold text-white shadow-xs ${
                    isSuspicious
                      ? "bg-gradient-to-r from-rose-600 to-red-500"
                      : isOverlapping
                        ? "bg-gradient-to-r from-amber-500 to-orange-500"
                        : "bg-gradient-to-r from-blue-500 to-indigo-500"
                  }`}
                  style={{
                    marginLeft: `${leftPct}%`,
                    width: `${widthPct}%`,
                  }}
                  title={`Contract #${contract.contractNo}: ${contract.startDate} to ${contract.completionDate} (₹${contract.avgPrice.toFixed(0)}/MT)`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ConsigneesForContract({
  contractNo,
  recipientContractsMap,
  loading,
}: {
  contractNo: string;
  recipientContractsMap: RecipientContractsMap | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="mt-2 pt-2 border-t text-[11px] text-muted-foreground">
        Loading consignees...
      </div>
    );
  }

  if (!recipientContractsMap) return null;

  const consignees = recipientContractsMap[contractNo] || [];

  if (consignees.length === 0) {
    return (
      <div className="mt-2 pt-2 border-t text-[11px] text-muted-foreground italic">
        No consignees found
      </div>
    );
  }

  return (
    <div className="mt-2 pt-2 border-t flex flex-col gap-1.5 text-[11px]">
      <div className="font-semibold text-foreground/80 flex items-center justify-between">
        <span>Invoiced Consignees ({consignees.length}):</span>
      </div>
      <div className="flex flex-col gap-1 max-h-24 overflow-y-auto pr-0.5">
        {consignees.map((c, i) => (
          <div
            key={i}
            className="flex items-start justify-between bg-background/80 px-2 py-1.5 rounded border text-[11px]"
          >
            <div
              className="flex flex-col min-w-0 w-[240px] shrink pr-2"
              title={`${c.consigneeName} (${c.consigneeCity}, ${c.consigneeRegion})`}
            >
              <span className="font-medium truncate">{c.consigneeName}</span>
              <span className="text-[10px] text-muted-foreground truncate">
                {c.consigneeCity}, {c.consigneeRegion}
              </span>
            </div>
            <div className="font-mono shrink-0 text-right text-[10.5px]">
              <span className="font-semibold">{c.totalQty.toFixed(0)} MT</span>{" "}
              <span className="text-muted-foreground">
                @ ₹{c.avgPrice.toFixed(0)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function OverlapInstanceTimeline({ instance }: { instance: OverlapInstance }) {
  const prev = instance.prevContract;
  const sub = instance.subsequentContract;

  const minStartDateStr =
    prev.startDate < sub.startDate ? prev.startDate : sub.startDate;
  const maxEndDateStr =
    prev.completionDate > sub.completionDate
      ? prev.completionDate
      : sub.completionDate;

  const days = useMemo(() => {
    if (!minStartDateStr || !maxEndDateStr) return [];
    const list: string[] = [];
    let curr = parseISO(minStartDateStr);
    const end = parseISO(maxEndDateStr);
    if (!isValid(curr) || !isValid(end) || curr > end) return [minStartDateStr];

    while (curr <= end) {
      list.push(format(curr, "yyyy-MM-dd"));
      curr = addDays(curr, 1);
    }
    return list;
  }, [minStartDateStr, maxEndDateStr]);

  const { prevMap, subMap, maxQty } = useMemo(() => {
    const pMap = new Map<string, number>();
    const sMap = new Map<string, number>();
    let max = 0;

    if (prev.dailyInvoices) {
      for (let i = 0; i < prev.dailyInvoices.length; i++) {
        const d = prev.dailyInvoices[i];
        if (d.date) {
          const dateKey = d.date.split("T")[0];
          const val = (pMap.get(dateKey) || 0) + d.qty;
          pMap.set(dateKey, val);
          if (val > max) max = val;
        }
      }
    }

    if (sub.dailyInvoices) {
      for (let i = 0; i < sub.dailyInvoices.length; i++) {
        const d = sub.dailyInvoices[i];
        if (d.date) {
          const dateKey = d.date.split("T")[0];
          const val = (sMap.get(dateKey) || 0) + d.qty;
          sMap.set(dateKey, val);
          if (val > max) max = val;
        }
      }
    }

    return { prevMap: pMap, subMap: sMap, maxQty: max || 1 };
  }, [prev.dailyInvoices, sub.dailyInvoices]);

  const overlapStart = sub.startDate ? sub.startDate.split("T")[0] : "";
  const overlapEnd = prev.completionDate
    ? prev.completionDate.split("T")[0]
    : "";

  const subColorClass = instance.isLowerPrice ? "bg-rose-600" : "bg-blue-600";

  return (
    <div className="w-full h-12 bg-muted/20 dark:bg-muted/10 rounded border flex items-end gap-[1px] overflow-hidden p-1">
      {days.map((day) => {
        const isOverlapDay = day >= overlapStart && day <= overlapEnd;
        const prevQty = prevMap.get(day) || 0;
        const subQty = subMap.get(day) || 0;

        const prevH = (prevQty / maxQty) * 100;
        const subH = (subQty / maxQty) * 100;

        return (
          <div
            key={day}
            className={`flex-1 h-full flex items-end justify-center gap-[1px] ${
              isOverlapDay ? "bg-amber-500/15" : ""
            }`}
            title={`${day}: Prev=${prevQty.toFixed(1)} MT, Sub=${subQty.toFixed(1)} MT`}
          >
            <div
              className="w-1/2 bg-amber-500 rounded-t-[1px] min-w-[1px]"
              style={{ height: `${prevH}%` }}
            />
            <div
              className={`w-1/2 rounded-t-[1px] min-w-[1px] ${subColorClass}`}
              style={{ height: `${subH}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}
