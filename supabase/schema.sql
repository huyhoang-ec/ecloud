-- Sổ của kho, chạy trên Supabase. Dán toàn bộ file này vào SQL Editor rồi bấm Run.
-- Chạy lại nhiều lần cũng không mất dữ liệu.

-- ===== Ai là chủ kho? Tài khoản được xác nhận đầu tiên. Người khác không đọc, không ghi được gì. =====

create schema if not exists private;

create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) = (
    select id from auth.users where email_confirmed_at is not null order by email_confirmed_at, id limit 1
  )
$$;

revoke all on function private.is_owner() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_owner() to authenticated;

-- ===== Các bảng =====

create table if not exists public.nodes (
  id               bigint generated always as identity primary key,
  parent_id        bigint references public.nodes (id) on delete cascade, -- trống là nằm ngoài cùng
  name             text not null check (name <> '' and name !~ '[\\/:*?"<>|]' and name !~ '[. ]$'),
  kind             text not null check (kind in ('folder', 'file')),
  size             bigint not null default 0 check (size >= 0),
  thumb_message_id bigint, -- tin nhắn chứa ảnh thu nhỏ
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz -- trống là đang dùng, có giá trị là đang trong thùng rác
);

-- Trong cùng một thư mục không được có hai tên giống nhau (không tính thùng rác).
create unique index if not exists one_name_per_folder
  on public.nodes (coalesce(parent_id, 0), name) where deleted_at is null;
create index if not exists nodes_parent on public.nodes (parent_id);

create table if not exists public.parts (
  node_id    bigint not null references public.nodes (id) on delete cascade,
  part_no    integer not null,
  message_id bigint not null,
  size       bigint not null, -- dung lượng gốc, trước khi mã hoá
  hash       text not null, -- SHA-256 của đúng những gì nằm trên Telegram
  primary key (node_id, part_no)
);

create table if not exists public.settings (
  id         integer primary key default 1 check (id = 1), -- chỉ có một dòng
  api_id     integer not null,
  api_hash   text not null,
  channel_id bigint -- kênh Telegram chứa file
);

-- Thêm sau, cho phần mã hoá.
alter table public.nodes add column if not exists encrypted boolean not null default false;
alter table public.settings add column if not exists vault jsonb; -- chìa chính đã bọc bằng mật khẩu mã hoá
alter table public.settings add column if not exists backups jsonb not null default '[]'; -- các bản sao lưu sổ trên Telegram

-- ===== Khoá: chỉ chủ kho đọc và ghi được =====

alter table public.nodes enable row level security;
alter table public.parts enable row level security;
alter table public.settings enable row level security;

drop policy if exists owner_only on public.nodes;
drop policy if exists owner_only on public.parts;
drop policy if exists owner_only on public.settings;
create policy owner_only on public.nodes to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
create policy owner_only on public.parts to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
create policy owner_only on public.settings to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

revoke all on public.nodes, public.parts, public.settings from anon;
grant select, insert, update, delete on public.nodes, public.parts, public.settings to authenticated;

-- ===== Kiểm tra thư mục chứa mỗi khi thêm hoặc chuyển chỗ =====

create or replace function private.check_parent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is null or current_setting('edrive.restoring', true) = 'on' then return new; end if;

  if not exists (select 1 from public.nodes where id = new.parent_id and kind = 'folder') then
    raise exception 'không tìm thấy thư mục';
  end if;

  if exists (
    with recursive up as (
      select id, parent_id from public.nodes where id = new.parent_id
      union all
      select n.id, n.parent_id from public.nodes n join up on n.id = up.parent_id
    )
    select 1 from up where id = new.id
  ) then
    raise exception 'không thể chuyển thư mục vào bên trong chính nó';
  end if;

  if new.deleted_at is null and exists (
    with recursive up as (
      select id, parent_id, deleted_at from public.nodes where id = new.parent_id
      union all
      select n.id, n.parent_id, n.deleted_at from public.nodes n join up on n.id = up.parent_id
    )
    select 1 from up where deleted_at is not null
  ) then
    raise exception 'thư mục chứa mục này đang ở trong thùng rác';
  end if;

  return new;
end $$;

-- Tính cả lúc khôi phục (deleted_at đổi): phải khôi phục thư mục chứa nó trước.
drop trigger if exists check_parent on public.nodes;
create trigger check_parent before insert or update of parent_id, deleted_at on public.nodes
  for each row execute function private.check_parent();

-- ===== Các việc trang web được yêu cầu =====

create or replace function public.create_folder(parent bigint, name text) returns public.nodes
language sql security invoker set search_path = '' as $$
  insert into public.nodes (parent_id, name, kind) values (parent, name, 'folder') returning *
$$;

-- Ghi file và các đoạn cùng lúc: hoặc ghi đủ tất cả, hoặc không ghi gì.
drop function if exists public.add_file(bigint, text, bigint, bigint, jsonb); -- bản cũ, chưa có mã hoá
create or replace function public.add_file(
  parent bigint, name text, size bigint, thumb bigint, parts jsonb, encrypted boolean)
returns public.nodes
language plpgsql security invoker set search_path = '' as $$
declare
  node public.nodes;
begin
  if size <= 0 or size is distinct from (select sum((p ->> 'size')::bigint) from jsonb_array_elements(parts) p) then
    raise exception 'dung lượng các đoạn không khớp với file';
  end if;
  insert into public.nodes (parent_id, name, kind, size, thumb_message_id, encrypted)
    values (parent, name, 'file', size, thumb, encrypted) returning * into node;
  insert into public.parts (node_id, part_no, message_id, size, hash)
    select node.id, (p ->> 'no')::integer, (p ->> 'messageId')::bigint, (p ->> 'size')::bigint, p ->> 'hash'
    from jsonb_array_elements(parts) p;
  return node;
end $$;

-- Dùng chung cho mọi việc sửa một mục: không tìm thấy thì báo lỗi thay vì im lặng.
create or replace function private.found(node public.nodes) returns public.nodes
language plpgsql set search_path = '' as $$
begin
  if node.id is null then raise exception 'mục này không còn trong kho'; end if;
  return node;
end $$;
grant execute on function private.found(public.nodes) to authenticated;

create or replace function public.move_node(node bigint, parent bigint, name text) returns public.nodes
language plpgsql security invoker set search_path = '' as $$
declare
  result public.nodes;
begin
  update public.nodes n set parent_id = parent, name = move_node.name
    where n.id = node and n.deleted_at is null returning n.* into result;
  return private.found(result);
end $$;

-- Dùng giờ của máy chủ, để đồng hồ máy bạn có sai cũng không xoá nhầm.
create or replace function public.trash_node(node bigint) returns public.nodes
language plpgsql security invoker set search_path = '' as $$
declare
  result public.nodes;
begin
  update public.nodes n set deleted_at = now()
    where n.id = node and n.deleted_at is null returning n.* into result;
  return private.found(result);
end $$;

create or replace function public.restore_node(node bigint) returns public.nodes
language plpgsql security invoker set search_path = '' as $$
declare
  result public.nodes;
begin
  update public.nodes n set deleted_at = null
    where n.id = node and n.deleted_at is not null returning n.* into result;
  return private.found(result);
end $$;

create or replace function public.set_thumb(node bigint, message bigint) returns public.nodes
language plpgsql security invoker set search_path = '' as $$
declare
  result public.nodes;
begin
  update public.nodes n set thumb_message_id = message where n.id = node returning n.* into result;
  return private.found(result);
end $$;

-- Các mục đã nằm trong thùng rác đủ số ngày, kèm mọi tin nhắn Telegram cần xoá theo.
create or replace function public.expired_nodes(days integer)
returns table (node_id bigint, message_ids bigint[])
language sql stable security invoker set search_path = '' as $$
  select old.id, (
    with recursive tree as (
      select n.id, n.thumb_message_id from public.nodes n where n.id = old.id
      union all
      select n.id, n.thumb_message_id from public.nodes n join tree on n.parent_id = tree.id
    )
    select coalesce(array_agg(m), '{}') from (
      select thumb_message_id as m from tree where thumb_message_id is not null
      union
      select p.message_id from public.parts p join tree on p.node_id = tree.id
    ) messages
  )
  from public.nodes old
  where old.deleted_at <= now() - make_interval(days => greatest(days, 0))
$$;

-- Xoá hẳn khỏi sổ. Chỉ xoá được mục đang trong thùng rác.
create or replace function public.forget_node(node bigint) returns void
language sql security invoker set search_path = '' as $$
  delete from public.nodes where id = node and deleted_at is not null
$$;

create or replace function public.save_settings(new_api_id integer, new_api_hash text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.settings (id, api_id, api_hash) values (1, new_api_id, new_api_hash)
  on conflict (id) do update set api_id = excluded.api_id, api_hash = excluded.api_hash
$$;

-- Chỉ thay két khi két hiện tại đúng là két cũ. Ghi đè nhầm két là mất chìa của mọi file.
create or replace function public.save_vault(new_vault jsonb, old_vault jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.settings set vault = new_vault
    where id = 1 and (vault is not distinct from nullif(old_vault, 'null'::jsonb) or vault = new_vault);
  if not found then
    raise exception 'két vừa được đổi ở thiết bị khác, hãy tải lại trang';
  end if;
end $$;

create or replace function public.save_channel(new_channel_id bigint) returns void
language sql security invoker set search_path = '' as $$
  update public.settings set channel_id = new_channel_id where id = 1
$$;

-- ===== Sao lưu và khôi phục sổ =====

-- Chụp cả sổ trong một lần, để các bảng luôn khớp nhau.
create or replace function public.export_catalog() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'nodes', (select coalesce(jsonb_agg(to_jsonb(n) order by n.id), '[]') from public.nodes n),
    'parts', (select coalesce(jsonb_agg(to_jsonb(p) order by p.node_id, p.part_no), '[]') from public.parts p),
    'vault', s.vault, 'channel_id', s.channel_id, 'backups', s.backups
  ) from public.settings s where s.id = 1
$$;

create or replace function public.add_backup(entry jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  update public.settings set backups = case
      when exists (select 1 from jsonb_array_elements(backups) b where b -> 'id' = entry -> 'id') then backups
      else backups || jsonb_build_array(entry)
    end
    where id = 1 returning backups
$$;

create or replace function public.drop_backups(ids bigint[]) returns void
language sql security invoker set search_path = '' as $$
  update public.settings set backups = (
    select coalesce(jsonb_agg(b order by place), '[]')
    from jsonb_array_elements(backups) with ordinality as list (b, place)
    where not (b ->> 'id')::bigint = any (ids)
  ) where id = 1
$$;

-- Chỉ dựng lại vào một kho còn trống, không bao giờ ghi đè.
create or replace function public.restore_catalog(snapshot jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.nodes) or exists (select 1 from public.settings where vault is not null) then
    raise exception 'kho này không trống nên không khôi phục đè lên được';
  end if;

  perform set_config('edrive.restoring', 'on', true); -- dữ liệu cũ đã đúng, không cần kiểm tra thư mục chứa
  insert into public.nodes overriding system value
    select * from jsonb_populate_recordset(null::public.nodes, snapshot -> 'nodes');
  perform set_config('edrive.restoring', '', true);
  insert into public.parts
    select * from jsonb_populate_recordset(null::public.parts, snapshot -> 'parts');

  -- Số thứ tự tiếp theo phải lớn hơn mọi số đã dùng.
  perform setval('public.nodes_id_seq', (select coalesce(max(id), 0) + 1 from public.nodes), false);

  update public.settings set vault = snapshot -> 'vault', backups = snapshot -> 'backups',
    channel_id = (snapshot ->> 'channel_id')::bigint where id = 1;
  if not found then raise exception 'chưa có cài đặt API_ID và API_HASH'; end if;
end $$;
grant usage, update on sequence public.nodes_id_seq to authenticated;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.create_folder(bigint, text)', 'public.add_file(bigint, text, bigint, bigint, jsonb, boolean)',
    'public.move_node(bigint, bigint, text)', 'public.trash_node(bigint)', 'public.restore_node(bigint)',
    'public.set_thumb(bigint, bigint)', 'public.expired_nodes(integer)', 'public.forget_node(bigint)',
    'public.save_settings(integer, text)', 'public.save_channel(bigint)', 'public.save_vault(jsonb, jsonb)',
    'public.export_catalog()', 'public.add_backup(jsonb)', 'public.drop_backups(bigint[])', 'public.restore_catalog(jsonb)'
  ]::regprocedure[] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema'; -- để trang web thấy ngay các thay đổi ở trên
