import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

function sqlString(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function backupDirectoryFromArgs(args) {
  let directory = process.env.BACKUP_DIR || 'backups';
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--dir' && args[index + 1]) {
      directory = args[index + 1];
      index += 1;
    } else if (args[index].startsWith('--dir=')) {
      directory = args[index].slice('--dir='.length);
      if (!directory) throw new Error('Provide a directory after --dir=');
    } else {
      throw new Error(`Unknown backup option: ${args[index]}`);
    }
  }
  return directory;
}

export function createBackup({
  databasePath = process.env.DB_PATH || 'data/gym.sqlite',
  backupDirectory = process.env.BACKUP_DIR || 'backups'
} = {}) {
  if (databasePath === ':memory:') throw new Error('Cannot back up an in-memory database');
  const sourcePath = resolve(databasePath);
  if (!existsSync(sourcePath)) throw new Error('Configured DB_PATH does not exist');
  const directory = resolve(backupDirectory);
  mkdirSync(directory, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace('.', '-');
  const suffix = randomBytes(4).toString('hex');
  const destinationPath = resolve(directory, `gym-${timestamp}-${process.pid}-${suffix}.sqlite`);
  if (destinationPath === sourcePath) throw new Error('Backup destination must differ from DB_PATH');
  if (existsSync(destinationPath)) throw new Error('A backup already exists at the generated destination');

  let source;
  try {
    source = new DatabaseSync(sourcePath);
    source.exec('PRAGMA busy_timeout = 5000');
    source.exec(`VACUUM INTO ${sqlString(destinationPath)}`);
    source.close();
    source = null;

    const snapshot = new DatabaseSync(destinationPath);
    try {
      const result = snapshot.prepare('PRAGMA integrity_check').get();
      if (result.integrity_check !== 'ok') throw new Error('Backup integrity check failed');
    } finally {
      snapshot.close();
    }
    return destinationPath;
  } catch (error) {
    source?.close();
    if (existsSync(destinationPath)) rmSync(destinationPath, { force: true });
    throw error;
  }
}

function main(args) {
  const backupDirectory = backupDirectoryFromArgs(args);
  const path = createBackup({ backupDirectory });
  console.log(`Verified SQLite backup created: ${path}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`SQLite backup failed: ${error.message}`);
    process.exitCode = 1;
  }
}
