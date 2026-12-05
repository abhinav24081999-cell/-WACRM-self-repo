export const instantFormEventDefaults = {
  new: 'Lead',
  interested: 'Interested',
  qualified: 'Qualified Lead',
  in_process: 'InProcess',
  converted: 'Converted',
  junk: 'JunkLead',
  not_interested: 'NotInterested',
} as const;

const messagingEventDefaults = {
  qualified: 'QualifiedLead',
  converted: 'Purchase',
} as const;

export function metaDefaultRules(
  accountId: string,
  sources: readonly string[]
) {
  return sources.flatMap((source) => {
    const defaults =
      source === 'meta_instant_form'
        ? instantFormEventDefaults
        : ['whatsapp', 'messenger', 'instagram_dm'].includes(source)
          ? messagingEventDefaults
          : {};
    return Object.entries(defaults).map(([stage, destination]) => ({
      account_id: accountId,
      source,
      stage,
      destination,
      delivery: 'automatic',
      test_mode: false,
    }));
  });
}
