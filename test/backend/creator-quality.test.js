const {test}=require('node:test');
const assert=require('node:assert/strict');
const {availableVideoFormats,videoLabel,hasAudio}=require('../../backend/utils/mediaQualities');
const {buildChapters,auditMetadata}=require('../../frontend/js/creator-utilities');
const video=(height,width,more={})=>({format_id:String(height),height,width,vcodec:'avc1',acodec:'aac',ext:'mp4',...more});
test('only observed qualities, no fabricated 4K',()=>{
 const f=[video(360,640),video(720,1280),video(1080,1920,{acodec:'none'})];
 assert.deepEqual(availableVideoFormats(f).map(x=>x.f.height),[720,360]);
 assert.equal(hasAudio(f),true);
});
test('4K available when a real 4K source and audio are present',()=>{
 const f=[video(2160,3840,{acodec:'none'}),{format_id:'audio',vcodec:'none',acodec:'aac'}];
 assert.equal(videoLabel(availableVideoFormats(f)[0].f),'4K UHD');
 assert.equal(availableVideoFormats([f[0]]).length,0);
 assert.notEqual(videoLabel(video(2160,1215)),'4K UHD');
});
test('chapter generator validates final duration and order',()=>{
 const valid=buildChapters('0:00 Intro\n0:30 Setup\n2:15 Demo','3:00');
 assert.deepEqual(valid.errors,[]);
 assert.equal(valid.output,'00:00 Intro\n00:30 Setup\n02:15 Demo');
 assert.ok(buildChapters('00:05 A\n00:10 B\n00:20 C','00:22').errors.length>=3);
 assert.equal(buildChapters('00:00 A\n00:20 B\n00:40 C','00:45').output,'');
});
test('metadata checklist checks actual text lengths and cannot promise a ranking',()=>{
 const result=auditMetadata('x'.repeat(101),'y'.repeat(5001),'topic');
 assert.equal(result.titleCount,101);
 assert.equal(result.descriptionCount,5001);
 assert.equal(result.checks[0].ok,false);
 assert.equal(result.checks[1].ok,false);
});
