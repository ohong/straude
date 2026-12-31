CREATE POLICY "Authenticated users can insert notifications as actor"
ON notifications
FOR INSERT
TO authenticated
WITH CHECK (actor_id = auth.uid());
;
