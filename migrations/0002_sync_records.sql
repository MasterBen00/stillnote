CREATE TABLE sync_heads (
  user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  write_id TEXT NOT NULL
) STRICT;

CREATE TABLE sync_records (
  user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('folder', 'note')),
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  value TEXT CHECK (value IS NULL OR json_valid(value)),
  PRIMARY KEY (user_id, kind, item_id)
) STRICT;
CREATE INDEX sync_records_revision ON sync_records(user_id, revision);

INSERT INTO sync_heads (user_id, revision, write_id)
SELECT user_id, revision, '' FROM account_libraries;

INSERT INTO sync_records (user_id, kind, item_id, revision, value)
SELECT library.user_id, 'folder', folder.value ->> '$.id', library.revision, folder.value
FROM account_libraries AS library, json_each(library.library, '$.folders') AS folder
UNION ALL
SELECT library.user_id, 'note', note.value ->> '$.id', library.revision, note.value
FROM account_libraries AS library, json_each(library.library, '$.notes') AS note;

-- Mirror writes from the old Worker during deployment. The new Worker writes directly to sync_records.
CREATE VIEW legacy_sync_bridge AS SELECT user_id, revision, library FROM account_libraries;

CREATE TRIGGER legacy_sync_bridge_insert INSTEAD OF INSERT ON legacy_sync_bridge
BEGIN
  SELECT RAISE(ABORT, 'The Stillnote library revision has changed')
  WHERE NEW.revision <> COALESCE((SELECT revision FROM sync_heads WHERE user_id = NEW.user_id), 0) + 1;

  INSERT INTO sync_heads (user_id, revision, write_id)
  VALUES (NEW.user_id, NEW.revision, '')
  ON CONFLICT (user_id) DO UPDATE SET revision = excluded.revision, write_id = '';

  UPDATE sync_records SET value = NULL, revision = NEW.revision
  WHERE user_id = NEW.user_id AND value IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM json_each(NEW.library, CASE sync_records.kind WHEN 'folder' THEN '$.folders' ELSE '$.notes' END) AS item
    WHERE item.value ->> '$.id' = sync_records.item_id
  );

  INSERT INTO sync_records (user_id, kind, item_id, revision, value)
  SELECT NEW.user_id, 'folder', folder.value ->> '$.id', NEW.revision, folder.value
  FROM json_each(NEW.library, '$.folders') AS folder
  WHERE 1
  ON CONFLICT (user_id, kind, item_id) DO UPDATE SET revision = excluded.revision, value = excluded.value
  WHERE sync_records.value IS NOT excluded.value;

  INSERT INTO sync_records (user_id, kind, item_id, revision, value)
  SELECT NEW.user_id, 'note', note.value ->> '$.id', NEW.revision, note.value
  FROM json_each(NEW.library, '$.notes') AS note
  WHERE 1
  ON CONFLICT (user_id, kind, item_id) DO UPDATE SET revision = excluded.revision, value = excluded.value
  WHERE sync_records.value IS NOT excluded.value;
END;

CREATE TRIGGER legacy_library_insert AFTER INSERT ON account_libraries
BEGIN
  INSERT INTO legacy_sync_bridge (user_id, revision, library) VALUES (NEW.user_id, NEW.revision, NEW.library);
END;

CREATE TRIGGER legacy_library_update AFTER UPDATE OF revision, library ON account_libraries
BEGIN
  INSERT INTO legacy_sync_bridge (user_id, revision, library) VALUES (NEW.user_id, NEW.revision, NEW.library);
END;
