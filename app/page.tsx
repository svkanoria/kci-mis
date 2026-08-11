import { Heading } from "@/components/typography/heading";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Users,
  TrendingDown,
  Route,
  Truck,
  MapPin,
  ChartNoAxesGantt,
  FileSpreadsheet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { HeaderTitleUpdater } from "./_components/headerTitleUpdater";

export default async function Home() {
  return (
    <div className="container mx-auto p-8 max-w-5xl">
      <HeaderTitleUpdater title="KCIL" />
      <div className="mb-12 text-center space-y-4">
        <Heading
          level="h1"
          className="text-4xl font-extrabold tracking-tight lg:text-5xl"
        >
          Investigative MIS
        </Heading>
        <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
          Select a report below to get started.
        </p>
      </div>

      <Section title="All Products">
        <ReportCard
          href="/top-customers"
          title="Top Customers"
          description="View and analyse top performing customers."
          icon={<Users className="w-6 h-6" />}
          iconContainerClassName="bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground"
        />
        <ReportCard
          href="/lost-customers"
          title="Lost Customers"
          description="View customers lost over time."
          icon={<TrendingDown className="w-6 h-6" />}
          iconContainerClassName="bg-destructive/10 text-destructive group-hover:bg-destructive group-hover:text-destructive-foreground"
        />
        <ReportCard
          href="/distribution-pattern"
          title="Distribution Pattern"
          description="View changes in distribution channels over time."
          icon={<Truck className="w-6 h-6" />}
          iconContainerClassName="bg-orange-500/10 text-orange-500 group-hover:bg-orange-500 group-hover:text-white"
        />
        <ReportCard
          href="/route-map"
          title="Route Map"
          description="View and analyse delivery routes and destinations."
          icon={<Route className="w-6 h-6" />}
          iconContainerClassName="bg-green-500/10 text-green-500 group-hover:bg-green-500 group-hover:text-white"
        />
        <ReportCard
          href="/sales-clusters"
          title="Sales Clusters"
          description="View geographical clusters of high sales quantities."
          icon={<MapPin className="w-6 h-6" />}
          iconContainerClassName="bg-indigo-500/10 text-indigo-500 group-hover:bg-indigo-500 group-hover:text-white"
        />
        <ReportCard
          href="/contract-overlaps"
          title="Contract Overlaps"
          description="Analyze overlapping sales contracts by consignee or recipient."
          icon={<ChartNoAxesGantt className="w-6 h-6" />}
          iconContainerClassName="bg-rose-500/10 text-rose-500 group-hover:bg-rose-500 group-hover:text-white"
        />
        <ReportCard
          href="/contract-consignees"
          title="Contract Consignees"
          description="View contracts and associated consignee breakdown."
          icon={<FileSpreadsheet className="w-6 h-6" />}
          iconContainerClassName="bg-teal-500/10 text-teal-500 group-hover:bg-teal-500 group-hover:text-white"
        />
      </Section>

      <Section title="Formaldehyde">
        <ReportCard
          href="/buying-pattern-fd"
          title="Buying Pattern FD"
          description="View and analyse Formaldehyde customer buying patterns."
          icon={<BarChart3 className="w-6 h-6" />}
          iconContainerClassName="bg-blue-500/10 text-blue-500 group-hover:bg-blue-500 group-hover:text-white"
        />
      </Section>
    </div>
  );
}

interface SectionProps {
  title: string;
  children: React.ReactNode;
}

function Section({ title, children }: SectionProps) {
  return (
    <div className="not-last:mb-6">
      <Heading level="h2" className="mb-2">
        {title}
      </Heading>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">{children}</div>
    </div>
  );
}

interface ReportCardProps {
  href: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  iconContainerClassName: string;
}

function ReportCard({
  href,
  title,
  description,
  icon,
  iconContainerClassName,
}: ReportCardProps) {
  return (
    <Link href={href} className="group block h-full">
      <div className="h-full rounded-xl border bg-card text-card-foreground shadow-sm transition-all hover:shadow-md hover:border-primary/50 p-6 flex flex-col">
        <div className="flex items-center gap-4 mb-4">
          <div
            className={cn(
              "p-3 rounded-lg transition-colors",
              iconContainerClassName,
            )}
          >
            {icon}
          </div>
          <h3 className="font-semibold text-xl">{title}</h3>
        </div>
        <p className="text-muted-foreground mb-6 grow">{description}</p>
        <div className="flex items-center text-sm font-medium text-primary mt-auto">
          View Report{" "}
          <ArrowRight className="ml-2 w-4 h-4 transition-transform group-hover:translate-x-1" />
        </div>
      </div>
    </Link>
  );
}
