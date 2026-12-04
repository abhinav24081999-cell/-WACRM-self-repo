-- Instagram and Messenger leads report Qualified and Converted to the client's own Meta datasets:
-- one dataset for the connected Page (Messenger) and one for its linked Instagram account. Events
-- are sent with the Page token saved in social_connections. Test codes let a workspace send test
-- events before going live.
ALTER TABLE public.meta_lead_integrations
  ADD COLUMN messenger_dataset_id text CHECK (messenger_dataset_id ~ '^[0-9]{1,40}$'),
  ADD COLUMN messenger_test_code text CHECK (char_length(messenger_test_code) BETWEEN 1 AND 64),
  ADD COLUMN instagram_dataset_id text CHECK (instagram_dataset_id ~ '^[0-9]{1,40}$'),
  ADD COLUMN instagram_test_code text CHECK (char_length(instagram_test_code) BETWEEN 1 AND 64);
