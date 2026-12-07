import type { OfferVersionPeriod } from '../../lib/contract-view';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@datum-cloud/datum-ui/select';
import { i18n } from '@lingui/core';
import { t } from '@lingui/core/macro';

/** A billing date as plain text: "Dec 12, 2026" (UTC). */
const versionDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** A version as the list names it: by when it was in force, and which is billed today. */
const versionLabel = (version: OfferVersionPeriod): string => {
  const from = versionDay(version.from);
  const through = version.through ? versionDay(version.through) : undefined;
  switch (version.role) {
    case 'next':
      return t`Next · from ${from}`;
    case 'current':
      return through ? t`Current · ${from} – ${through}` : t`Current · since ${from}`;
    default:
      return through ? `${from} – ${through}` : from;
  }
};

/**
 * Picks a version of the offer to show, newest first. Each published change
 * of the services is a version, kept with the Offer it was published as.
 */
export function OfferVersionSelect({
  versions,
  value,
  onChange,
}: {
  /** Oldest first, as offerVersionPeriods gives them. */
  versions: readonly OfferVersionPeriod[];
  /** The shown version's Offer name. */
  value: string;
  onChange: (name: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={t`Offer version`}
        className="h-8 min-h-0 w-auto gap-2 text-xs whitespace-nowrap">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {[...versions].reverse().map((version) => (
          <SelectItem key={version.name} value={version.name} className="text-xs">
            {versionLabel(version)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
