<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    @vite(str_starts_with(request()->path(), 'admin') ? 'resources/js/admin.ts' : 'resources/js/app.ts')
    <x-inertia::head />
</head>
<body>
    <x-inertia::app />
</body>
</html>
