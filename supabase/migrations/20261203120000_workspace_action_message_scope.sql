-- The workspace action trigger from 20261123125000_workspace_plans_roles
-- read NEW.account_id / OLD.account_id for public.messages, which has no
-- such column, so every message an agent wrote through the signed-in
-- client (sending from the inbox) failed with
-- 'record "old" has no field "account_id"'. Resolve a message's workspace
-- through its conversation, as the other child tables already do.
CREATE OR REPLACE FUNCTION private.enforce_workspace_action()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_account_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'contact_tags' THEN
      SELECT account_id INTO v_account_id FROM public.contacts
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.contact_id ELSE NEW.contact_id END;
    WHEN 'flow_nodes' THEN
      SELECT account_id INTO v_account_id FROM public.flows
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.flow_id ELSE NEW.flow_id END;
    WHEN 'automation_steps' THEN
      SELECT account_id INTO v_account_id FROM public.automations
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.automation_id ELSE NEW.automation_id END;
    WHEN 'messages' THEN
      -- messages carries no account_id; its workspace is the conversation's.
      SELECT account_id INTO v_account_id FROM public.conversations
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.conversation_id ELSE NEW.conversation_id END;
    WHEN 'broadcast_recipients' THEN
      SELECT account_id INTO v_account_id FROM public.broadcasts
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.broadcast_id ELSE NEW.broadcast_id END;
    ELSE v_account_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.account_id ELSE NEW.account_id END;
  END CASE;
  IF TG_OP = 'DELETE' AND v_account_id IS NULL THEN RETURN OLD; END IF;
  IF TG_ARGV[0] <> '' AND NOT public.workspace_action_allowed(v_account_id, TG_ARGV[0]) THEN
    RAISE EXCEPTION 'Your workspace role cannot perform this action' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_ARGV[1] <> '' AND NOT public.workspace_feature_allowed(v_account_id, TG_ARGV[1]) THEN
    RAISE EXCEPTION 'Your workspace plan does not include this feature' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.enforce_workspace_action() FROM PUBLIC, anon, authenticated;
