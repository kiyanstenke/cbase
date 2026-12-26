-- gateway.db as users.js of v0.15.1 wrote it (initUsers, createUser for "root" and "ada", createSession, upsertPushDevice), one statement a line. Made-up values; password and token: RELEASED in gateway-harness.mjs.
CREATE TABLE container_resources ( user_id TEXT PRIMARY KEY, ram_gib INTEGER NOT NULL, cpu_prio TEXT NOT NULL, cpu_max INTEGER, changed_at INTEGER, changed_of TEXT );
CREATE TABLE login_proven ( name TEXT NOT NULL, address TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (name, address) );
CREATE TABLE public_links ( id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, source TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER , pass_hash TEXT, pass_salt TEXT);
CREATE TABLE push_cursors ( user_id TEXT PRIMARY KEY, notice_id INTEGER NOT NULL DEFAULT 0 );
CREATE TABLE push_devices ( installation_id TEXT NOT NULL, user_id TEXT NOT NULL, token TEXT NOT NULL, environment TEXT NOT NULL, locale TEXT NOT NULL DEFAULT 'en', created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, last_status INTEGER NOT NULL DEFAULT 0, last_reason TEXT NOT NULL DEFAULT '', last_push_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, installation_id) );
CREATE TABLE schedule_termine ( user_id TEXT PRIMARY KEY, next_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL );
CREATE TABLE sessions ( token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL );
CREATE TABLE users ( id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL , locked_at INTEGER NOT NULL DEFAULT 0, erase_requested_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_public_links_user ON public_links(user_id);
CREATE UNIQUE INDEX idx_push_token ON push_devices(token, environment);
CREATE INDEX idx_push_user ON push_devices(user_id);
CREATE INDEX idx_sessions_user ON sessions(user_id);
INSERT INTO push_devices (installation_id, user_id, token, environment, locale, created_at, last_seen, last_status, last_reason, last_push_at) VALUES ('00000000-0000-4000-8000-0000000000d1', 'cb39f96e-f295-4998-ab80-0da43acdbf2c', 'abababababababababababababababababababababababababababababababab', 'sandbox', 'en', 1798224407321, 1798224407321, 0, '', 0);
INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES ('206e3643bced509f5fafbf243e5fe8ce5ca579b9cc94c5fc17bdf3e3b6191f61', 'cb39f96e-f295-4998-ab80-0da43acdbf2c', 1798224407320, 1798224407320);
INSERT INTO users (id, username, pass_hash, salt, role, created_at, locked_at, erase_requested_at) VALUES ('848febbe-e5d7-486a-9cdc-61081a28af0b', 'root', 'd505e366a3d6bf5defb3262a555b6298f94d6620851e79c58c4c1c36605ea6e5c47b2a144b592db3971ab42f6c061eb4a25a5ff80f5b0d4b17e87562949c7228', '5df08de492087f95186940e70e4017b6', 'admin', 1798224407271, 0, 0);
INSERT INTO users (id, username, pass_hash, salt, role, created_at, locked_at, erase_requested_at) VALUES ('cb39f96e-f295-4998-ab80-0da43acdbf2c', 'ada', 'c77b66fc62f4fb214f5536a963bdf5f58963382c27a5678ecb4209908b08970875372b5b27fd0afdceb6baed0935a22eff819f86f78e323c7c600625c1d7766d', 'b711ba50f41c10e41319a9c47c6196c8', 'user', 1798224407296, 0, 0);
