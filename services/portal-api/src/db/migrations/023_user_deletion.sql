-- Delete a user (Users & roles, ADMIN): the request disables the user at once (sessions end, sign-in refused) and starts a
-- 24-hour grace period with Undo; then the scheduler hides the user from the portal (deleted_at) and notifies the admin.
-- The row stays, so the audit log, approvals, designs and requests keep pointing to who did what.
-- active_before_delete: the active state Undo puts back.
ALTER TABLE users
  ADD COLUMN delete_requested_at  timestamptz,
  ADD COLUMN delete_requested_by  uuid REFERENCES users(id),
  ADD COLUMN active_before_delete boolean,
  ADD COLUMN deleted_at           timestamptz;
