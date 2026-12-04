begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into auth.users(instance_id,id,aud,role,raw_app_meta_data,raw_user_meta_data,is_anonymous,created_at,updated_at) values
 ('00000000-0000-0000-0000-000000000000','a1290000-0000-4000-8000-000000000001','authenticated','authenticated','{}','{}',false,now(),now()),
 ('00000000-0000-0000-0000-000000000000','a1290000-0000-4000-8000-000000000002','authenticated','authenticated','{}','{}',false,now(),now()),
 ('00000000-0000-0000-0000-000000000000','a1290000-0000-4000-8000-000000000003','authenticated','authenticated','{}','{}',true,now(),now());
insert into public.groups(id,name,created_by) values
 ('b1290000-0000-4000-8000-000000000001','Premium A','a1290000-0000-4000-8000-000000000001'),
 ('b1290000-0000-4000-8000-000000000002','Premium B','a1290000-0000-4000-8000-000000000003');
insert into public.group_members(group_id,profile_id,role,added_by) values
 ('b1290000-0000-4000-8000-000000000001','a1290000-0000-4000-8000-000000000001','owner','a1290000-0000-4000-8000-000000000001'),
 ('b1290000-0000-4000-8000-000000000001','a1290000-0000-4000-8000-000000000002','member','a1290000-0000-4000-8000-000000000001'),
 ('b1290000-0000-4000-8000-000000000002','a1290000-0000-4000-8000-000000000003','owner','a1290000-0000-4000-8000-000000000003');
insert into public.shopping_lists(id,group_id,name,postal_code,created_by) values
 ('c1290000-0000-4000-8000-000000000001','b1290000-0000-4000-8000-000000000001','Weekly','28001','a1290000-0000-4000-8000-000000000001');
insert into public.shopping_intents(shopping_list_id,raw_text,normalized_name,requested_quantity)
 values ('c1290000-0000-4000-8000-000000000001','Pan','pan',1);

select extensions.is((public.get_premium_policy()->>'enforcement_enabled')::boolean,false,'installation remains free');
select extensions.ok(not has_function_privilege('authenticated','public.publish_premium_policy(boolean,integer,text)','EXECUTE'),'clients cannot change policy');
select extensions.ok(not has_function_privilege('authenticated','public.record_billing_snapshot(uuid,text,timestamptz,boolean,timestamptz,timestamptz,timestamptz,text,text)','EXECUTE'),'clients cannot grant subscriptions');
select extensions.ok(not has_function_privilege('authenticated','public.reserve_premium_voice_request(uuid,uuid,text)','EXECUTE'),'clients cannot reserve quota for arbitrary users');
select extensions.ok(not has_function_privilege('authenticated','private.manage_shopping_template(uuid,text,uuid,uuid,uuid,text)','EXECUTE'),'the original template function cannot bypass premium');
select extensions.ok(not has_function_privilege('anon','public.get_premium_status()','EXECUTE'),'anonymous API role cannot inspect access');
select extensions.throws_ok($$select public.publish_premium_policy(null,50,'production')$$,'22023','Invalid premium configuration','invalid flag preserves policy');

select set_config('request.jwt.claims','{"sub":"a1290000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select extensions.ok((public.get_premium_status()->>'canUseAi')::boolean,'non-subscriber can use IA in free mode');
select extensions.is(public.get_premium_status()->>'actorId','a1290000-0000-4000-8000-000000000001','access responses identify their authenticated owner');
select public.manage_shopping_template('d1290000-0000-4000-8000-000000000001','save','b1290000-0000-4000-8000-000000000001',
 shopping_list_id=>'c1290000-0000-4000-8000-000000000001',template_name=>'Weekly');
select set_config('test.premium_template',(select id::text from public.shopping_templates where group_id='b1290000-0000-4000-8000-000000000001'),true);
reset role;
select public.publish_premium_policy(true,1,'sandbox');
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',clock_timestamp(),true,
 now()-interval '2 hours',now()+interval '1 month',now()+interval '1 month','monthly','app_store');
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000002','production',clock_timestamp(),true,
 now()-interval '2 hours',now()+interval '1 month',now()+interval '1 month','monthly','play_store');
select extensions.throws_ok($$select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000003','sandbox',now(),false)$$,
 '42501','A linked account is required','anonymous identities cannot receive purchases');
set local role authenticated;
select extensions.ok((public.get_premium_status()->>'active')::boolean,'verified linked subscriber has access');
select extensions.is((public.get_premium_status()->>'aiRemaining')::integer,1,'quota starts at the configured limit');
select set_config('request.jwt.claims','{"sub":"a1290000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select extensions.ok(not (public.get_premium_status()->>'active')::boolean,'different billing environment cannot grant access');
select extensions.ok(not (public.get_premium_status()->>'canUseTemplates')::boolean,'premium does not spread to other group members');
select extensions.throws_ok($$select public.manage_shopping_template('d1290000-0000-4000-8000-000000000002','apply','b1290000-0000-4000-8000-000000000001',
 template_id=>current_setting('test.premium_template')::uuid,shopping_list_id=>'c1290000-0000-4000-8000-000000000001')$$,
 'PT403','Esta función requiere Premium. Actualiza la app o abre Premium en Ajustes.','direct template RPC requires premium');
select extensions.lives_ok($$select public.manage_shopping_template('d1290000-0000-4000-8000-000000000003','rename','b1290000-0000-4000-8000-000000000001',
 template_id=>current_setting('test.premium_template')::uuid,template_name=>'Renamed')$$,'non-subscribers can still manage saved templates');
select extensions.is((select count(*)::integer from public.shopping_templates where group_id='b1290000-0000-4000-8000-000000000001'),1,'saved data stays accessible');
reset role;
select extensions.throws_ok($$select public.assert_voice_ai_access('a1290000-0000-4000-8000-000000000002')$$,
 'PT403','Esta función requiere Premium. Actualiza la app o abre Premium en Ajustes.','voice server authorization enforces premium');
select extensions.lives_ok($$select public.reserve_premium_voice_request('a1290000-0000-4000-8000-000000000001',
 'e1290000-0000-4000-8000-000000000001',repeat('a',64))$$,'subscriber reserves the last unit');
select extensions.throws_ok($$select public.reserve_premium_voice_request('a1290000-0000-4000-8000-000000000001',
 'e1290000-0000-4000-8000-000000000002',repeat('a',64))$$,'PT429',
 'Has agotado las interpretaciones IA de este período. Puedes usar el modo local.','next request cannot exceed quota');
select extensions.throws_ok($$select public.reserve_premium_voice_request('a1290000-0000-4000-8000-000000000001',
 'e1290000-0000-4000-8000-000000000001',repeat('a',64))$$,'PT409',
 'Este dictado ya se ha enviado. No se volverá a consumir cuota; inicia otro dictado si necesitas repetirlo.','technical retries cannot invoke or charge twice');
select extensions.is((select requests from private.premium_ai_usage where actor_id='a1290000-0000-4000-8000-000000000001'),1,'rejections do not consume extra quota');
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',now()-interval '1 minute',false);
select extensions.ok((select active from private.billing_subscriptions where actor_id='a1290000-0000-4000-8000-000000000001' and environment='sandbox'),'older snapshots cannot override newer verification');
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',clock_timestamp(),false);
select extensions.throws_ok($$select public.assert_voice_ai_access('a1290000-0000-4000-8000-000000000001')$$,
 'PT403','Esta función requiere Premium. Actualiza la app o abre Premium en Ajustes.','verified revocation removes premium');
select public.publish_premium_policy(false,1,'sandbox');
select extensions.lives_ok($$select public.assert_voice_ai_access('a1290000-0000-4000-8000-000000000003')$$,'free switch allows anonymous sessions without billing');
select extensions.lives_ok($$select public.reserve_premium_voice_request('a1290000-0000-4000-8000-000000000001',
 'e1290000-0000-4000-8000-000000000003',repeat('a',64))$$,'free switch bypasses commercial quota');
select extensions.is((select requests from private.premium_ai_usage where actor_id='a1290000-0000-4000-8000-000000000001'),1,'free uses do not modify paid period counters');
set local role authenticated;
select extensions.lives_ok($$select public.manage_shopping_template('d1290000-0000-4000-8000-000000000004','apply','b1290000-0000-4000-8000-000000000001',
 template_id=>current_setting('test.premium_template')::uuid,shopping_list_id=>'c1290000-0000-4000-8000-000000000001')$$,'free switch restores template applications');
reset role;
select public.publish_premium_policy(true,1,'sandbox');
set local role authenticated;
select extensions.lives_ok($$select public.manage_shopping_template('d1290000-0000-4000-8000-000000000004','apply','b1290000-0000-4000-8000-000000000001',
 template_id=>current_setting('test.premium_template')::uuid,shopping_list_id=>'c1290000-0000-4000-8000-000000000001')$$,'completed operation remains recoverable after the policy changes');
select extensions.is((select count(*)::integer from public.shopping_intents where shopping_list_id='c1290000-0000-4000-8000-000000000001'),2,'policy changes and retries never duplicate products');
reset role;
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',clock_timestamp(),true,
 now()-interval '1 hour',now()+interval '1 month',now()+interval '1 month','monthly','app_store');
select extensions.lives_ok($$select public.reserve_premium_voice_request('a1290000-0000-4000-8000-000000000001',
 'e1290000-0000-4000-8000-000000000004',repeat('b',64))$$,'a new verified period gets a new quota');
select extensions.is((select count(*)::integer from private.premium_ai_usage where actor_id='a1290000-0000-4000-8000-000000000001'),2,'previous periods stay distinct');

select public.enqueue_billing_event('premium-event','sandbox',array['a1290000-0000-4000-8000-000000000001']::uuid[]);
select public.enqueue_billing_event('premium-event','sandbox',array['a1290000-0000-4000-8000-000000000001']::uuid[]);
select extensions.is((select count(*)::integer from private.billing_events where event_id='premium-event'),1,'webhook inbox is idempotent');
select extensions.ok(exists(select 1 from public.billing_reconciliation_targets('sandbox') where actor_id='a1290000-0000-4000-8000-000000000001'),'unprocessed events remain repairable');
select extensions.ok(public.claim_billing_reconciliation('a1290000-0000-4000-8000-000000000001'),'first reconciliation allowed');
select extensions.ok(not public.claim_billing_reconciliation('a1290000-0000-4000-8000-000000000001'),'rapid reconciliation is rate limited');
update private.billing_subscriptions set checked_at=now()-interval '25 hours'
 where actor_id='a1290000-0000-4000-8000-000000000001' and environment='sandbox';
select extensions.throws_ok($$select public.assert_voice_ai_access('a1290000-0000-4000-8000-000000000001')$$,
 'PT503','Actualiza el estado de tu suscripción y reintenta.','stale verification is temporary failure rather than another purchase');
select set_config('request.jwt.claims','{"sub":"a1290000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select extensions.ok((public.get_premium_status()->>'verificationRequired')::boolean,'client can distinguish stale verification from no subscription');
select extensions.throws_ok($$select public.manage_shopping_template('d1290000-0000-4000-8000-000000000005','save','b1290000-0000-4000-8000-000000000002',
 shopping_list_id=>'c1290000-0000-4000-8000-000000000001',template_name=>'Foreign')$$,
 '42501','No tienes acceso a las plantillas de este grupo.','premium never bypasses group authorization');
reset role;
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',clock_timestamp(),true,
 now()-interval '1 hour',now()+interval '1 month',now()+interval '1 month','monthly','app_store');
select extensions.ok((select processed_at is not null from private.billing_events where event_id='premium-event'),'verified inbox events become processed');
select public.record_billing_snapshot('a1290000-0000-4000-8000-000000000001','sandbox',clock_timestamp(),true,
 now()-interval '1 month',now()-interval '1 minute',now()-interval '1 minute','monthly','app_store');
select extensions.throws_ok($$select public.assert_voice_ai_access('a1290000-0000-4000-8000-000000000001')$$,
 'PT403','Esta función requiere Premium. Actualiza la app o abre Premium en Ajustes.','expiration is enforced without waiting for a webhook');
insert into private.premium_voice_requests(request_id,actor_id,input_hash,created_at)
 values ('e1290000-0000-4000-8000-000000000010','a1290000-0000-4000-8000-000000000001',repeat('a',64),now()-interval '8 days');
select extensions.ok(not exists(select 1 from private.premium_voice_requests where request_id='e1290000-0000-4000-8000-000000000010'),'request metadata expires even without billing configured');
select * from extensions.finish();
rollback;
