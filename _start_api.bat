@echo off 
title VarChatBot API 
cd /d "C:\Users\HP\Downloads\shopify-ai-chatbot (4)\shopify-ai-chatbot-clean\apps\api" 
echo Starting API server on port 4000... 
npx tsx --env-file=../../.env src/index.ts 
pause 
