<?php

namespace App\Http\Middleware;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\URL;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    protected $rootView = 'app';

    public function share(Request $request): array
    {
        return [
            ...parent::share($request),
            'roots' => fn () => [
                'url' => $request->root(),
                'defaults' => URL::getDefaultParameters(),
                'route' => [
                    'name' => $request->route()?->getName(),
                    'params' => $request->route()?->originalParameters(),
                ],
            ],
        ];
    }
}
