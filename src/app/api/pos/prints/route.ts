import { NextRequest, NextResponse } from 'next/server';
import { purchaseOrdersDB, searchPrints } from '@/lib/po-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET ?q=640-778&mode=dwg|part -> prints from past POs whose DWG# or PART#
 * contains q. mode=dwg: one row per drawing (PO header); mode=part: one row
 * per part + rev (PO lines).
 */
export async function GET(request: NextRequest) {
  try {
    const q = request.nextUrl.searchParams.get('q') ?? '';
    const mode = request.nextUrl.searchParams.get('mode') === 'dwg' ? 'dwg' : 'part';
    return NextResponse.json(searchPrints(await purchaseOrdersDB.prints(), q, mode));
  } catch (error) {
    console.error('Error searching prints:', error);
    return NextResponse.json({ error: 'Failed to search prints' }, { status: 500 });
  }
}
