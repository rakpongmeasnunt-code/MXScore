-- Run once in Supabase > SQL Editor, AFTER publishing the new app.js.
-- Replace the text CHANGE-ME with a new, long sync key.
update public.lap_leagues
set sync_key = 'CHANGE-ME',
    state = state #- '{settings,cloud}' #- '{settings,pin}',
    version = version + 1,
    updated_at = now()
where id = 'mxscore';
