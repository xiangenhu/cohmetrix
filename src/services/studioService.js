'use strict';
const {getStore}=require('./aiStore');
const {fromEnvironment}=require('./studioAI');
const appUrl=process.env.APP_URL||'https://neocohmetrix.skoonline.org';
const config=fromEnvironment({...process.env,GENAI_CALLBACK_URL:process.env.STUDIO_GENAI_CALLBACK_URL||new URL('/api/studio/ai/callback',appUrl).href});
const path=key=>{if(!/^(pending|grants|identities|owners|bindings)\/[a-f0-9]{64}$/.test(key))throw Error('Invalid Studio key.');return 'studio/v1/'+key+'.json';};
const storage={get bucket(){return getStore().bucket;},async _readVersioned(key){
 const file=getStore().bucket.file(key);
 try{const [metadata]=await file.getMetadata();const [body]=await getStore().bucket.file(file.name,{generation:metadata.generation}).download();return {data:JSON.parse(body.toString()),generation:Number(metadata.generation)};}
 catch(error){if(error.code===404)return {data:null,generation:0};throw error;}
}};
module.exports=require('./studioCore').createStudio({storage,authService:require('./auth'),config});
