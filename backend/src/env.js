import fs from 'node:fs'
import dotenv from 'dotenv'

dotenv.config()
if (fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local', override: true })
} else if (fs.existsSync('backend/.env.local')) {
  dotenv.config({ path: 'backend/.env.local', override: true })
}
