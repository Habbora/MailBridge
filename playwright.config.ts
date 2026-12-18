import {defineConfig} from '@playwright/test'
export default defineConfig({testDir:'tests/browser',timeout:60000,use:{locale:'pt-BR',channel:'chrome',headless:true}})
