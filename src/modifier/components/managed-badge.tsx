import { Lock } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { managedBadgeText } from "@/modifier/use-cases/describe-modifier";

/** Insignia de lo que administra la integración: texto e ícono de candado. */
export default function ManagedBadge({
  integrationName,
  className,
}: {
  integrationName: string | null;
  className?: string;
}) {
  return (
    <Badge variant="secondary" className={className}>
      <Lock aria-hidden="true" className="mr-1 h-3 w-3" />
      {managedBadgeText(integrationName)}
    </Badge>
  );
}
