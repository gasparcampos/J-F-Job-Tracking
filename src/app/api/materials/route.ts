import { NextRequest, NextResponse } from 'next/server';
import { materialsDB } from '@/lib/materials-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET: every material (from the live listener, no Firestore reads). */
export async function GET() {
  try {
    return NextResponse.json(await materialsDB.findAll({ live: true }));
  } catch (error) {
    console.error('Error fetching materials:', error);
    return NextResponse.json({ error: 'Failed to fetch materials' }, { status: 500 });
  }
}

/** POST: new material; it gets the next material number. */
export async function POST(request: NextRequest) {
  try {
    return NextResponse.json(await materialsDB.create(await request.json()));
  } catch (error) {
    console.error('Error creating material:', error);
    return NextResponse.json({ error: 'Failed to create material' }, { status: 500 });
  }
}
