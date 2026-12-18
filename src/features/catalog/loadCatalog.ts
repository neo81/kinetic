import { catalogRequest } from '../../app/recentRequests';
import { supabase } from '../../lib/supabase/client';

export function loadCatalog(user: string) {
  if (!supabase) throw new Error('Missing client');
  const client = supabase;
  return catalogRequest.read(user, async () => {
    const { data, error } = await client
      .from('exercises')
      .select(`
        id,
        name,
        name_en,
        equipment,
        description,
        description_en,
        user_id,
        is_active,
        search_aliases, image_key,
        muscle_groups(code, name)
      `)
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (error) throw error;

    return (data ?? []).map((item: any) => ({
      id: item.id,
      name: item.name,
      nameEn: item.name_en ?? undefined,
      description: item.description ?? undefined,
      descriptionEn: item.description_en ?? undefined,
      equipment: item.equipment ?? undefined,
      aliases: item.search_aliases,
      imageKey: item.image_key ?? undefined,
      muscleGroup: item.muscle_groups?.name || '',
      muscleGroupCode: item.muscle_groups?.code || '',
      sets: [],
      isCustom: !!item.user_id,
    }));
  });
}
