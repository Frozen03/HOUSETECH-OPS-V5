const path=require('path');require('dotenv').config({path:path.resolve(__dirname,'../.env')});require('dotenv').config({path:path.resolve(__dirname,'.env')});require('dotenv').config({path:'/etc/secrets/.env'});
const storage=require('./v5-storage');
storage.connect(process.env.DATA_DIR||path.join(__dirname,'data')).then(()=>require('./server')).catch(async e=>{console.error('V5 zagon ni uspel:',e.message);await storage.close().catch(()=>{});process.exitCode=1;});
