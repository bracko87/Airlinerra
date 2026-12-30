BEGIN;
CREATE TABLE public.airlinerra_roadmap_tasks (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_id text UNIQUE, title text NOT NULL CHECK(length(trim(title))>0), description text NOT NULL DEFAULT '', stage text NOT NULL DEFAULT 'ideas' CHECK(stage IN ('ideas','planned','development','testing','ready','deployment','completed','archived')), position integer NOT NULL DEFAULT 0, priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')), published boolean NOT NULL DEFAULT false, categories text[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.airlinerra_roadmap_admins (user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE);
CREATE TABLE public.airlinerra_roadmap_private (task_id uuid PRIMARY KEY REFERENCES public.airlinerra_roadmap_tasks(id) ON DELETE CASCADE, internal_notes text NOT NULL DEFAULT '', source_snapshot jsonb);
ALTER TABLE public.airlinerra_roadmap_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.airlinerra_roadmap_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.airlinerra_roadmap_private ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.airlinerra_roadmap_tasks,public.airlinerra_roadmap_admins,public.airlinerra_roadmap_private FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.airlinerra_roadmap_admins TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.airlinerra_roadmap_tasks,public.airlinerra_roadmap_private TO authenticated;
CREATE POLICY roadmap_admin_self ON public.airlinerra_roadmap_admins FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
CREATE POLICY roadmap_read ON public.airlinerra_roadmap_tasks FOR SELECT TO authenticated USING(published OR EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid())));
CREATE POLICY roadmap_insert ON public.airlinerra_roadmap_tasks FOR INSERT TO authenticated WITH CHECK(EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid())));
CREATE POLICY roadmap_update ON public.airlinerra_roadmap_tasks FOR UPDATE TO authenticated USING(EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid()))) WITH CHECK(EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid())));
CREATE POLICY roadmap_notes ON public.airlinerra_roadmap_private FOR ALL TO authenticated USING(EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid()))) WITH CHECK(EXISTS(SELECT 1 FROM public.airlinerra_roadmap_admins WHERE user_id=(SELECT auth.uid())));
COMMIT;