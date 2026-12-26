const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize, createCatalog, publicResponse, validHandle, validId, mediaUrl } = require('../../backend/services/storyCatalog');

const now = 1798280000;
const photo = 'https://cdninstagram.com/image.jpg?token=secret';
const video = 'https://scontent.xx.fbcdn.net/movie.mp4';
const still = {pk:'3780012345678901234',media_type:1,taken_at:now-20,image_versions2:{candidates:[
  {url:'https://cdninstagram.com/small.jpg',width:100,height:100},{url:photo,width:720,height:1280},
]}};
const movie = {id:'3980123456789012345_100',media_type:2,taken_at:now*1000,video_versions:[
  {url:'https://cdninstagram.com/low.mp4',type:101},{url:video,type:103}],display_url:photo};

test('public story lists preserve large IDs and expose only same-origin media endpoints',() => {
  for (const data of [[movie,still,still],{data:{items:[movie,still]}},
      {reels:{'100':{user:{username:'Demo'},items:[movie,still]}}},{reels_media:[{items:[movie,still]}]}]) {
    const catalog = normalize(data,'demo',now);
    assert.equal(catalog.count,2);
    assert.equal(catalog.stories[0].url,photo);
    assert.equal(catalog.stories[1].url,video);
    assert.equal(catalog.stories[1].timestamp,now);
    const response = publicResponse('demo',catalog,'3980123456789012345');
    assert.equal(response.count,1);
    assert.equal(response.stories[0].url,'/api/stories/demo/media/3980123456789012345');
    assert.doesNotMatch(JSON.stringify(response),/fbcdn|secret|cdninstagram/);
    assert.equal(publicResponse('demo',catalog,'7').status,'expired');
  }
});

test('private, expired, restricted and mismatched Stories never appear as downloadable files',() => {
  assert.equal(normalize({is_private:true,items:[still]},'demo',now).status,'private');
  assert.equal(normalize({data:{is_restricted:true,items:[still]}},'demo',now).status,'restricted');
  assert.equal(normalize({data:{items:[]}},'demo',now).status,'empty');
  assert.equal(normalize({success:false,error:'provider failure'},'demo',now).status,'unavailable');
  assert.equal(normalize({profile_pic_url:photo},'demo',now).status,'unavailable');
  for (const invalid of [{...still,user:{username:'different'}},{...movie,video_versions:[]},
    {...still,is_besties:true},{...still,taken_at:now-86400},{...movie,expiring_at:now},
    {...still,owner:{is_private:true}},{...movie,audience:'close_friends'}]) {
    assert.equal(normalize([invalid],'demo',now).count,0);
  }
});

test('handles, exact IDs and media locations are verified independently',() => {
  for (const name of ['bad name','abc..def','stories','a/b','a'.repeat(31),'.dot']) assert.equal(validHandle(name),false);
  assert.ok(validHandle('demo_1.test'));
  assert.ok(validId('1234567890123456789'));
  assert.ok(!validId('123?name=1'));
  for (const url of ['http://cdninstagram.com/a','https://badcdninstagram.com/a','https://cdninstagram.com.invalid/a',
    'https://example.com','https://cdninstagram.com:9999/a','blob:abc']) assert.equal(mediaUrl(url),null);
});

test('concurrent lookups share a request and the cache stops at exact Story expiry',async () => {
  let clock=now*1000, calls=0;
  const lookup=createCatalog(async () => {
    calls++;
    return {success:true,data:{items:[{...still,expiring_at:now+1}]}};
  },() => clock);
  const [a,b] = await Promise.all([lookup('demo'),lookup('Demo')]);
  assert.equal(a.count,1);
  assert.equal(b.count,1);
  assert.equal((await lookup('demo')).count,1);
  assert.equal(calls,1);
  clock+=1000;
  assert.equal((await lookup('demo')).count,0);
  assert.equal(calls,2);
});

test('an upstream outage is retryable and cannot look like an empty account',async () => {
  let clock=0, calls=0;
  const lookup=createCatalog(async () => {
    if (!calls++) throw Error('network');
    return {success:true,data:[still]};
  },() => clock);
  assert.equal((await lookup('demo')).status,'unavailable');
  clock+=6000;
  assert.equal((await lookup('demo')).status,'ready');
});
