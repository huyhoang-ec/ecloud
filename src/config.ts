// To change these, write them in a .env file, see .env.example.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './secrets.ts'

const file = join(import.meta.dirname, '../.env')
if (existsSync(file)) process.loadEnvFile(file)

const { ECLOUD_LANGUAGE, ECLOUD_LETTER, ECLOUD_CACHE_DIR = join(HOME, 'cache'), ECLOUD_CACHE_SIZE = '5G', ECLOUD_CACHE_AGE = '1h' } = process.env

if (ECLOUD_LETTER !== undefined && !/^[D-Z]:$/i.test(ECLOUD_LETTER)) throw new Error('ECLOUD_LETTER must be a drive letter, such as E:')

if (ECLOUD_LANGUAGE !== undefined && !/^(en|vi)$/.test(ECLOUD_LANGUAGE)) throw new Error('ECLOUD_LANGUAGE must be en or vi')

export const wantedLanguage = ECLOUD_LANGUAGE // when missing, language.ts asks once
export const wantedLetter = ECLOUD_LETTER?.toUpperCase() // when missing, letter.ts picks one
export const cacheDir = ECLOUD_CACHE_DIR
export const cacheSize = ECLOUD_CACHE_SIZE
export const cacheAge = ECLOUD_CACHE_AGE
export const catalogFile = join(HOME, 'catalog.db')
export const logFile = join(HOME, 'rclone.log')
