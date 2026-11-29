import { defineConfig } from 'vite'
import { glob } from 'glob'
import path from 'path'
import { fileURLToPath } from 'url'
import fse from 'fs-extra'
import fs from 'fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.resolve(__dirname, '../dist')

// Find all HTML files
const htmlFiles = glob.sync('**/*.html', {
  cwd: __dirname,
  ignore: ['node_modules/**', 'dist/**']
})

console.log(`Found ${htmlFiles.length} HTML files`)

// Brain question-bank data (every file inside a sub-folder of quizx/Brain/,
// e.g. "quizx/Brain/NEET SS/...") is served from Cloudflare R2
// (see quizx/Brain/brain-r2.js). It stays in GitHub as the source of truth but
// is NOT copied into the Cloudflare Pages output (Pages 20,000-file limit).
// Brain's own pages, brain.js, brain-r2.js, file-manifest.json and
// website_metadata.json (directly inside quizx/Brain/) are still deployed.
const BRAIN_QBANK_DATA = /^quizx\/Brain\/[^/]+\//
const isBrainQbankData = (file) => BRAIN_QBANK_DATA.test(file.split(path.sep).join('/'))
let skippedQbankFiles = 0
const deployable = (files) => files.filter(file => {
  if (isBrainQbankData(file)) {
    skippedQbankFiles++
    return false
  }
  return true
})

export default defineConfig({
  // The repository keeps the legacy static site in frontend/, but Cloudflare
  // Pages publishes the repository-level dist/ directory. Keeping the Vite
  // root explicit makes the same paths work from both the root npm script and
  // a direct Vite invocation.
  root: __dirname,
  build: {
    outDir: outputDir,
    emptyOutDir: true,
    assetsDir: 'assets',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html')
      }
    }
  },
  plugins: [
    {
      name: 'copy-all-files',
      closeBundle() {
        // Vite's root is frontend/, while the deploy artifact belongs at the
        // repository root. Do not write copied legacy pages into frontend/dist.
        const deployDir = outputDir

        // Copy all HTML files
        deployable(htmlFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })
        
        // Copy all CSS files
        const cssFiles = glob.sync('**/*.css', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**']
        })
        deployable(cssFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })
        
        // Copy and wrap JavaScript files to work as ES modules
        const jsFiles = glob.sync('**/*.js', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**', 'vite.config.js', 'fix-*.js']
        })
        deployable(jsFiles).forEach(file => {
          const src = path.join(__dirname, file)
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          
          let content = fs.readFileSync(src, 'utf8')
          
          // Check if file already has import/export (already a module)
          const hasModuleSyntax = /^(import |export )/m.test(content)
          
          if (!hasModuleSyntax) {
            // Wrap in IIFE to make it compatible with type="module"
            // But still allow it to work as a regular script
            content = `// Auto-wrapped for ES module compatibility\n${content}`
          }
          
          fs.writeFileSync(dest, content)
        })
        
        // Copy all JSON files (including webmanifest)
        const jsonFiles = glob.sync('**/*.{json,webmanifest}', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**', 'package.json', 'package-lock.json']
        })
        deployable(jsonFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })
        
        // Copy text files (ads.txt, robots.txt, sitemap.txt, etc.)
        const txtFiles = glob.sync('**/*.txt', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**']
        })
        deployable(txtFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })
        
        // Copy XML files (sitemap.xml, robots, RSS feeds, etc.)
        const xmlFiles = glob.sync('**/*.xml', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**']
        })
        deployable(xmlFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })

        // Cloudflare Pages control files have no extension, so keep them
        // explicitly in the deploy artifact as well.
        for (const file of ['_headers', '_redirects']) {
          const source = path.join(__dirname, file)
          if (fs.existsSync(source)) {
            const dest = path.join(deployDir, file)
            fse.copySync(source, dest)
          }
        }
        
        // ✅ FIXED: Copy images and other assets INCLUDING VIDEO FILES
        const assetFiles = glob.sync('**/*.{png,jpg,jpeg,gif,svg,ico,webp,woff,woff2,ttf,eot,mp4,webm,mov,avi}', {
          cwd: __dirname,
          ignore: ['node_modules/**', 'dist/**']
        })
        deployable(assetFiles).forEach(file => {
          const dest = path.join(deployDir, file)
          fse.ensureDirSync(path.dirname(dest))
          fse.copySync(path.join(__dirname, file), dest)
        })
        
        console.log(`Copied:`)
        console.log(`- ${htmlFiles.length} HTML files`)
        console.log(`- ${cssFiles.length} CSS files`)
        console.log(`- ${jsFiles.length} JavaScript files`)
        console.log(`- ${jsonFiles.length} JSON/Manifest files`)
        console.log(`- ${txtFiles.length} Text files (ads.txt, etc.)`)
        console.log(`- ${xmlFiles.length} XML files (sitemap.xml, etc.)`)
        console.log(`- ${assetFiles.length} Asset files`)
        console.log(`Skipped ${skippedQbankFiles} Brain question-bank files (served from Cloudflare R2)`)
      }
    }
  ],
  server: {
    host: '0.0.0.0',
    port: 5000,
    strictPort: true,
    allowedHosts: true,
    open: false
  }
})
