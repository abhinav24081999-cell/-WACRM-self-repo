import { expect, it } from "vitest";
import { inboxCapiLabel, inboxLeadKey, inboxThreadKey, type InboxMetaLead, type StoredCapiEvent } from "./labels";

const time = "2026-11-23T10:00:00.000Z";
const event: StoredCapiEvent = {
  id: "1", source: "whatsapp", stage: "qualified", destination: "QualifiedLead",
  test_mode: false, state: "accepted", event_time: time, sent_at: time, attempted_at: time, attempts: 1, reason: null,
};
const lead: InboxMetaLead = {
  contact_id: "contact", source: "whatsapp", status: "qualified", meta_event_key: "whatsapp:click:click",
  attribution: {ctwa_clid: "click", whatsapp_business_account_id: "123"},
  lead_status_history: [{status: "qualified"}], conversion_feedback_events: [],
};

it("keeps Meta form events and other social identities off the WhatsApp row", () => {
  const thread = {id: "thread", contact_id: "contact", channel_account_id: "123", channel_sender_id: "456"};
  const instagram = {...lead, source: "instagram_dm", meta_event_key: "instagram_dm:123:456:referral"};
  const instagramKey = inboxLeadKey(instagram);
  expect(instagramKey).toBe(inboxThreadKey({...thread, channel: "instagram"}));
  expect(instagramKey).not.toBe(inboxThreadKey({...thread, channel: "messenger"}));
  expect(instagramKey).not.toBe(inboxThreadKey({...thread, channel: "whatsapp"}));
  expect(instagramKey).not.toBe(inboxThreadKey({...thread, channel: "instagram", channel_sender_id: "789"}));
  expect(instagramKey).not.toBe(inboxThreadKey({...thread, channel: "instagram", contact_id: "another"}));
  expect(inboxLeadKey({...instagram, source: "messenger"})).toBeNull();
});

it("labels a reached, configured qualification as unsent, and leaves referrals without a conversion blank", () => {
  const rule = {messagingAccount: "123", stages: {qualified: {test_mode: false}}};
  expect(inboxCapiLabel(lead, rule, false)?.latest).toEqual({status: "not_sent", test: false, stage: "qualified"});
  expect(inboxCapiLabel({...lead, status: "new", lead_status_history: []}, rule, false)).toBeUndefined();
  expect(inboxCapiLabel({...lead, attribution: null}, rule, false)).toBeUndefined();
  expect(inboxCapiLabel(lead, undefined, false)).toBeUndefined();
  expect(inboxCapiLabel(lead, {...rule, messagingAccount: "456"}, false)).toBeUndefined();
  // A live rule is not satisfied by a test event, and stages other than Qualified and Converted are ignored.
  expect(inboxCapiLabel({...lead, conversion_feedback_events: [{...event, stage:"new"}, {...event, test_mode: true, state: "tested"}]}, rule, false)?.latest)
    .toEqual({status: "not_sent", test: false, stage: "qualified"});
  expect(inboxCapiLabel({...lead, status: "new", lead_status_history: [], conversion_feedback_events: [{...event, stage: "new"}]}, rule, false))
    .toBeUndefined();
});

it("labels unsent Instant Form and WhatsApp conversions, and explains a missing deal value", () => {
  const form = {...lead, source: "meta_instant_form", meta_event_key: "meta_instant_form:42", status: "converted",
    lead_status_history: [{status: "converted"}], attribution: null};
  const formRule = {stages: {qualified: {test_mode: false}, converted: {test_mode: false}}};
  const qualified = {...event, source: "meta_instant_form", destination: "Qualified Lead"};
  expect(inboxCapiLabel({...form, conversion_feedback_events: [qualified]}, formRule, false)?.latest)
    .toEqual({status: "not_sent", test: false, stage: "converted"});
  expect(inboxCapiLabel({...form, conversion_feedback_events: [qualified, {...qualified, id: "2", stage: "converted", destination: "Converted"}]}, formRule, false)?.latest)
    .toEqual({status: "accepted", test: false, stage: "converted"});
  const converted = {...lead, status: "converted", lead_status_history: [{status: "converted"}]};
  const whatsappRule = {messagingAccount: "123", stages: {qualified: {test_mode: false}, converted: {test_mode: false}}};
  expect(inboxCapiLabel({...converted, conversion_feedback_events: [event]}, whatsappRule, false)?.latest)
    .toEqual({status: "not_sent", test: false, stage: "converted"});
  const purchase = {...event, id: "3", stage: "converted" as const, destination: "Purchase"};
  expect(inboxCapiLabel({...converted, conversion_feedback_events: [event, {...purchase, state: "skipped", reason: "missing_purchase_value"}]}, whatsappRule, false)?.latest)
    .toEqual({status: "skipped", test: false, stage: "converted", issue: "value"});
  expect(inboxCapiLabel({...converted, conversion_feedback_events: [event, purchase]}, whatsappRule, false)?.latest)
    .toEqual({status: "accepted", test: false, stage: "converted"});
  // Without a Converted rule, a converted chat only reports Qualified.
  expect(inboxCapiLabel(converted, {messagingAccount: "123", stages: {qualified: {test_mode: false}}}, false)?.latest)
    .toEqual({status: "not_sent", test: false, stage: "qualified"});
});

it.each(["pending", "sending", "retrying", "failed", "skipped", "needs_review", "accepted"] as const)
  ("uses the latest qualified event’s current %s state over an older positive receipt", (state) => {
    const conversion_feedback_events = [{...event, stage: "new" as const}, {...event, id: "2", state, attempts: 3}];
    expect(inboxCapiLabel({...lead, conversion_feedback_events}, undefined, false)?.latest).toMatchObject({status: state, test: false, stage: "qualified"});
  });

it("tells every agent why delivery failed, limits reason codes to admins, and identifies tests", () => {
  const failed = {...lead, conversion_feedback_events: [{...event, state: "failed" as const, reason: "meta_error_190"}]};
  expect(inboxCapiLabel(failed, undefined, false)?.latest).toEqual({status: "failed", test: false, stage: "qualified", issue: "credentials"});
  expect(inboxCapiLabel(failed, undefined, false)?.events[0].issue).toBe("credentials");
  expect(inboxCapiLabel(failed, undefined, false)?.events[0]).not.toHaveProperty("reason");
  expect(inboxCapiLabel(failed, undefined, true)?.events[0].reason).toBe("meta_error_190");
  expect(inboxCapiLabel({...lead, conversion_feedback_events: [{...event, test_mode: true, state: "tested"}]}, undefined, false)?.latest)
    .toEqual({status: "tested", test: true, stage: "qualified"});
});
