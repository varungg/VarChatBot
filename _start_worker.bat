@echo off 
title VarChatBot Worker 
cd /d "C:\Users\HP\Downloads\shopify-ai-chatbot (4)\shopify-ai-chatbot-clean\apps\worker" 
echo Starting background worker... 
npx tsx --env-file=../../.env src/index.ts 
pause 
