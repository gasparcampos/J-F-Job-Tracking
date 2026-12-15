# One-off: export the Access extra parts to JSON for import-extra-parts.mjs.
# Access keeps extra parts inside MASTER (PART_* columns), not in a table of
# their own; a row counts as an extra part when it has a place, qty or notes.
# Usage: powershell -File scripts/legacy/export-extra-parts.ps1 <ACCESS_FRONTEND.accdb> <out.json>
param([string]$Db, [string]$Out)
$cs = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Db;Mode=Read"
$c = New-Object System.Data.OleDb.OleDbConnection $cs; $c.Open()
$cmd = $c.CreateCommand()
$cmd.CommandText = @"
SELECT ID, [JOB#], COMPANY, [DWG#], [PART#], [PO##], NAME, [HEAT#], [OERDER DATE],
  PART_UBICACION, PART_QTY, PART_NOTES, PART_DATE, EMPP_, PART_EXIT, PART_JF, [PART-ACTIVE]
FROM MASTER
WHERE Len(Trim(PART_UBICACION & ''))>0 OR Len(Trim(PART_QTY & ''))>0 OR Len(Trim(PART_NOTES & ''))>0
ORDER BY ID
"@
$rd = $cmd.ExecuteReader()
$rows = New-Object System.Collections.Generic.List[object]
while ($rd.Read()) {
  $r = [ordered]@{}
  for ($i = 0; $i -lt $rd.FieldCount; $i++) {
    if ($rd.IsDBNull($i)) { continue }
    $v = $rd.GetValue($i)
    if ($v -is [datetime]) { $v = $v.ToString('yyyy-MM-dd') }
    elseif ($v -is [string]) { $v = $v.Trim(); if ($v -eq '') { continue } }
    elseif ($v -is [bool]) { }
    else { $v = [string]$v }
    $r[$rd.GetName($i)] = $v
  }
  $rows.Add($r)
}
$rd.Close(); $c.Close()
[IO.File]::WriteAllText($Out, ($rows | ConvertTo-Json -Depth 3 -Compress), [Text.UTF8Encoding]::new($false))
"rows=$($rows.Count)"
