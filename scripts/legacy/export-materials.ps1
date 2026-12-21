# One-off: export the Access material stock (table tblSuppliers) to JSON for
# import-materials.mjs. HRC, CODES and CONTADORS are always empty there, and
# DESCRIPCION1 just joins the other columns, so they're left out.
# Usage: powershell -File scripts/legacy/export-materials.ps1 <ACCESS_FRONTEND.accdb> <out.json>
param([string]$Db, [string]$Out)
$cs = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Db;Mode=Read"
$c = New-Object System.Data.OleDb.OleDbConnection $cs; $c.Open()
$cmd = $c.CreateCommand()
$cmd.CommandText = @"
SELECT CONTADOR, CODE, QTY, HEAT, OD, ID, LONG, PO, REF_JF, [IN], PLACE, TYPEE, EMPLOYEE, SPECT, CLASE, NOTAS, [MATERIAL EXIT], ACTIVE
FROM tblSuppliers
ORDER BY CONTADOR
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
