-- Uploads write the bytes before the planner registers the attachment.
-- Storage's upsert permission check also needs SELECT on the candidate row.
create function private.can_stage_vendor_photo(path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null
    and private.can_access_photo(path)
    -- Read through RLS here so an archived attachment still reserves its path.
    and not exists(select from public.vendor_photos where storage_path=path);
$$;
revoke all on function private.can_stage_vendor_photo(text) from public,anon,authenticated;
grant execute on function private.can_stage_vendor_photo(text) to authenticated;

create policy wedding_photo_upload_probe on storage.objects for select to authenticated
  using (
    bucket_id='vendor-photos'
    and storage.allow_only_operation('storage.object.upload')
    and private.can_access_photo(name)
    and private.can_stage_vendor_photo(name)
  );
