package service

// All four scopes share a Redis Cluster hash tag. Admission and outcome updates
// are atomic across scopes and nodes; Redis TIME is the production clock.
const channelCircuitScript = `
local cmd=cjson.decode(ARGV[1])
local clock=redis.call('TIME')
local now=cmd.now
if now==0 then now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000) end
local states={}
local function fresh() return {phase='closed',["until"]=0,level=0,streak=0,probe='',lease=0,successes=0,warm=0,notified=0,trip_total=0,trip_failed=0,trip_streak=0,buckets={},active={}} end
local function covered_by_failure(i,outcomes)
 if outcomes[1] and outcomes[1]>=2 then return true end
 if i==4 and ((outcomes[2] and outcomes[2]>=2) or (outcomes[3] and outcomes[3]>=2)) then return true end
 return outcomes[i] and outcomes[i]>=2
end
for i,key in ipairs(KEYS) do local raw=redis.call('GET',key);states[i]=raw and cjson.decode(raw) or fresh() end
local result={allowed=true,probe=false,blocked=-1,events={}}
if cmd.op=='view' then result.states=states;result.events=cjson.null;return cjson.encode(result) end
if cmd.op=='acquire' then
 for i,s in ipairs(states) do
  if s.phase=='warmup' and now-s.warm>=60000 then s=fresh();states[i]=s end
  if s.phase=='open' or s.phase=='half_open' then
   if now<s["until"] or (s.probe~='' and s.lease>now) then result.allowed=false;if result.blocked==-1 or i==1 or i==3 then result.blocked=i-1 end end
  elseif s.phase=='warmup' then
   s.active=s.active or {};local active=0
   for token,lease in pairs(s.active) do if lease<=now then s.active[token]=nil else active=active+1 end end
   local capacity=1;if now-s.warm>=30000 then capacity=2 end
   if active>=capacity then result.allowed=false;if result.blocked==-1 or i==1 or i==3 then result.blocked=i-1 end end
   local percent=10;if now-s.warm>=30000 then percent=50 end
   if cmd.samples[i]>=percent then result.allowed=false;if result.blocked==-1 or i==1 or i==3 then result.blocked=i-1 end end
  end
 end
 if not result.allowed then result.events=cjson.null;return cjson.encode(result) end
 for _,s in ipairs(states) do
  if s.phase=='open' or s.phase=='half_open' then s.phase='half_open';s.probe=cmd.token;s.lease=now+60000;result.probe=true end
  if s.phase=='warmup' then s.active[cmd.token]=now+60000;result.probe=true end
 end
else
 for i,s in ipairs(states) do
  local owns=s.phase=='half_open' and s.probe==cmd.token
  if cmd.op=='renew' then
   if owns then s.lease=now+60000 end
   if s.active and s.active[cmd.token] then s.active[cmd.token]=now+60000 end
  else
   if s.active then s.active[cmd.token]=nil end
   if s.phase=='warmup' and now-s.warm>=60000 then s=fresh();states[i]=s end
   local outcome=0;if cmd.op=='complete' then outcome=cmd.outcomes[i] end
   if owns then s.probe='';s.lease=0 end
   if owns and outcome==0 and cmd.op=='complete' and covered_by_failure(i,cmd.outcomes) then outcome=2 end
   if outcome==0 then
    if owns then s["until"]=now+1000 end
   elseif s.phase~='open' and not(s.phase=='half_open' and not owns) then
    if outcome==1 and owns then
     s.successes=s.successes+1
     if s.successes>=2 then
      s.phase='warmup';s.warm=now;s.successes=0;s.streak=0;s.trip_total=0;s.trip_failed=0;s.trip_streak=0;s.buckets={};s.notified=0
      table.insert(result.events,{index=i-1,phase='recovering',["until"]=0})
     else s["until"]=now+5000 end
    else
     local trip=false
     local total=0;local failed=0
     if cmd.count[i] and (s.phase=='closed' or s.phase=='warmup') then
      local width=math.max(1000,math.ceil(cmd.limits.window/60))
      local tick=tostring(math.floor(now/width));local cutoff=now-cmd.limits.window
      for k,v in pairs(s.buckets) do
       if tonumber(k)*width<=cutoff then s.buckets[k]=nil else total=total+v.total;failed=failed+v.failed end
      end
      if total==0 then s.streak=0 end
      local b=s.buckets[tick] or {total=0,failed=0};b.total=b.total+1;total=total+1
      if outcome~=1 then b.failed=b.failed+1;failed=failed+1;s.streak=s.streak+1 else s.streak=0 end
      s.buckets[tick]=b
      local streak_threshold=math.max(cmd.limits.threshold,math.min(math.floor(total/50),cmd.limits.threshold*5))
      trip=s.streak>=streak_threshold or (failed>=cmd.limits.threshold and total>=cmd.limits.min_samples and failed*100>=total*cmd.limits.rate)
     end
     if outcome~=1 and (owns or s.phase=='warmup' or outcome>=3 or trip) then
      if total==0 then total=1;failed=1 end
      s.trip_total=total;s.trip_failed=failed;s.trip_streak=math.max(s.streak,1)
      s.level=math.min(s.level+1,16)
      local delay=cmd.limits.base
      for n=2,s.level do delay=math.min(delay*2,cmd.limits.max) end
      delay=math.min(cmd.limits.max,math.floor(delay*(80+cmd.jitter)/100))
      if outcome==3 then delay=math.min(cmd.limits.max,math.max(delay,cmd.retry_after)) end
      s.active={};s.phase='open';s["until"]=now+math.max(delay,1000);s.successes=0;s.streak=0;s.buckets={}
      if s.notified==0 or now-s.notified>=1800000 then
       s.notified=now;table.insert(result.events,{index=i-1,phase='open',["until"]=s["until"]})
      end
     end
    end
   end
  end
 end
end
for i,key in ipairs(KEYS) do states[i].updated=now;redis.call('SET',key,cjson.encode(states[i]),'PX',172800000) end
-- Redis Lua represents an empty table as {}, so use a JSON null for no events.
if #result.events==0 then result.events=cjson.null end
return cjson.encode(result)
`
