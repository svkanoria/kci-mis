"use client";

import {
  Filter,
  FilterFormValues,
  FilterProps,
} from "@/app/_components/filter";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Controller } from "react-hook-form";
import { plantCoords } from "@/lib/constants";

interface ExtendedFilterFormValues extends FilterFormValues {
  plant: string;
}

export function ExtendedFilter({
  initialPlant,
  ...props
}: FilterProps<ExtendedFilterFormValues> & {
  initialPlant?: string;
}) {
  const plants = Object.keys(plantCoords);

  return (
    <Filter<ExtendedFilterFormValues>
      {...props}
      extraDefaultValues={{
        plant: initialPlant ?? "all",
      }}
      onExtraSubmit={(data, params) => {
        if (data.plant && data.plant !== "all") {
          params.set("plant", data.plant);
        }
      }}
      renderExtraFields={(control) => (
        <Controller
          control={control}
          name="plant"
          render={({ field }) => (
            <Select onValueChange={field.onChange} value={field.value}>
              <SelectTrigger className="w-[170px]">
                <SelectValue placeholder="Select Plant" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Plants</SelectItem>
                {plants.map((plantId) => (
                  <SelectItem key={plantId} value={plantId}>
                    Plant {plantId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      )}
    />
  );
}
