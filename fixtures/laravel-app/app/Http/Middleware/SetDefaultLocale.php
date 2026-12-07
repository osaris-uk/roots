<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\URL;
use Symfony\Component\HttpFoundation\Response;

/** Exercises URL::defaults(): `{locale}` is filled in at runtime, never in the manifest. */
class SetDefaultLocale
{
    public function handle(Request $request, Closure $next): Response
    {
        URL::defaults(['locale' => $request->route('locale') ?? 'en']);

        return $next($request);
    }
}
