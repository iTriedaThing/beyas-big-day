-- Disposable plain-Postgres Storage stub. Never run against Supabase.
create schema storage;
create table storage.buckets(id text primary key,name text not null,public boolean not null default false,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null references storage.buckets(id),name text not null,unique(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated,anon;
grant select,insert,update,delete on storage.objects to authenticated;
-- Supabase Storage sets this when it probes caller permissions for an API request.
create function storage.allow_only_operation(expected_operation text) returns boolean
language sql stable as $$
  select coalesce(current_setting('storage.operation',true)=expected_operation,false);
$$;
