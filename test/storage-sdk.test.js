const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {Storage}=require('@google-cloud/storage');
test('installed GCS transport can upload and read an owned JSON file against an offline HTTP emulator',async()=>{
  const calls=[];
  const server=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    calls.push({method:req.method,url:req.url,body,authorization:req.headers.authorization});
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({name:'users/fixture/config.json',bucket:'u04-fixture',generation:'1',size:'18',contentType:'application/json'}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const client=new Storage({projectId:'offline-u04',apiEndpoint:'http://127.0.0.1:'+server.address().port,useAuthWithCustomEndpoint:false});
    const file=client.bucket('u04-fixture').file('users/fixture/config.json');
    await file.save(JSON.stringify({kept:'native-data'}),{resumable:false,validation:false,contentType:'application/json'});
    const [metadata]=await file.getMetadata();
    assert.equal(metadata.name,'users/fixture/config.json');
    assert(calls.some(call=>call.method==='POST'&&call.url.includes('uploadType=multipart')&&call.body.includes('native-data')));
    assert(calls.some(call=>call.method==='GET'&&decodeURIComponent(call.url).includes('users/fixture/config.json')));
    assert(calls.every(call=>call.authorization===undefined));
  }finally{await new Promise(resolve=>server.close(resolve));}
});
