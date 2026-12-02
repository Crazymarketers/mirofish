-- Security signals can come from any signed-in user (for example an owner probing a console action),
-- but only the platform may read or manage alerts. This function is the one write path for those users.
-- Repeats from the same user within an hour fold into one open alert.
create or replace function admin.record_security_signal(p_kind text, p_severity text, p_summary text, p_detail jsonb)
returns uuid language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare v_id uuid; v_user uuid := app.current_user_id(); v_tenant uuid := app.current_tenant();
begin
  if not app.has_context() then
    raise exception 'A signed request context is required' using errcode = '42501';
  end if;
  select id into v_id from admin.security_alerts
   where kind = p_kind and status = 'open' and created_at > now() - interval '1 hour'
     and detail->>'userId' = v_user::text
   order by created_at desc limit 1;
  if v_id is not null then
    update admin.security_alerts
       set detail = jsonb_set(detail, '{count}', to_jsonb(coalesce((detail->>'count')::int, 1) + 1))
     where id = v_id;
    return v_id;
  end if;
  insert into admin.security_alerts(tenant_id, kind, severity, summary, detail)
  values (v_tenant, p_kind, p_severity, left(p_summary, 300),
          coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('userId', v_user, 'role', app.current_role(), 'count', 1))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function admin.record_security_signal(text,text,text,jsonb) from public;
grant execute on function admin.record_security_signal(text,text,text,jsonb) to proveandlaunch_app;
