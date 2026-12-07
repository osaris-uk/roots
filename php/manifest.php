<?php

/**
 * roots — route manifest generator.
 *
 * Run from the Laravel application root:
 *
 *     php node_modules/@osaris-uk/roots/php/manifest.php
 *
 * Boots the application exactly like `artisan` does and prints a JSON manifest
 * of every *named* route to STDOUT. Works with `route:cache`.
 *
 * Deliberately never includes `url`, `port` or `URL::defaults()`: those are
 * runtime values and reach the browser through the Inertia shared prop.
 */

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Contracts\Routing\UrlRoutable;
use Illuminate\Routing\Route;
use Illuminate\Support\Reflector;

$root = getcwd();

if (! is_file($root.'/vendor/autoload.php') || ! is_file($root.'/bootstrap/app.php')) {
    fwrite(STDERR, "roots: run this script from the Laravel application root (no vendor/autoload.php or bootstrap/app.php in {$root}).\n");
    exit(2);
}

// Anything printed while booting (deprecations, dumps, banners) must not corrupt the JSON.
ob_start();

try {
    require $root.'/vendor/autoload.php';

    /** @var \Illuminate\Foundation\Application $app */
    $app = require $root.'/bootstrap/app.php';
    $app->make(Kernel::class)->bootstrap();

    $manifest = [
        'version' => 1,
        'routes' => [],
    ];

    foreach ($app['router']->getRoutes()->getRoutes() as $route) {
        /** @var Route $route */
        $name = $route->getName();

        // Unnamed routes, and the names Laravel invents for unnamed routes when caching.
        if ($name === null || $name === '' || str_starts_with($name, 'generated::')) {
            continue;
        }

        $uri = $route->uri();
        $domain = $route->getDomain();

        preg_match_all('/\{(\w+?)(\?)?\}/', ($domain ?? '').'/'.$uri, $matches, PREG_SET_ORDER);

        $parameters = [];
        $optional = [];
        foreach ($matches as $match) {
            $parameters[] = $match[1];
            if (($match[2] ?? '') === '?') {
                $optional[] = $match[1];
            }
        }

        $manifest['routes'][$name] = [
            'uri' => $uri,
            'domain' => $domain,
            'methods' => array_values($route->methods()),
            'wheres' => (object) $route->wheres,
            'parameters' => $parameters,
            'optional' => $optional,
            'bindings' => (object) roots_bindings($app, $route, $parameters),
        ];
    }

    ksort($manifest['routes']);
} catch (Throwable $e) {
    ob_end_clean();
    fwrite(STDERR, 'roots: failed to read routes: '.get_class($e).': '.$e->getMessage()."\n  at ".$e->getFile().':'.$e->getLine()."\n");
    exit(1);
}

ob_end_clean();

fwrite(STDOUT, json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)."\n");
exit(0);

/**
 * Binding keys per parameter: explicit fields (`{post:slug}`) win, otherwise the
 * route key of the type-hinted UrlRoutable (`getRouteKeyName()`).
 *
 * @param  list<string>  $parameters
 * @return array<string, string>
 */
function roots_bindings($app, Route $route, array $parameters): array
{
    $bindings = [];

    foreach ($route->bindingFields() as $parameter => $field) {
        $bindings[$parameter] = $field;
    }

    try {
        $signature = $route->signatureParameters(['subClass' => UrlRoutable::class]);
    } catch (Throwable) {
        // Missing controller class, invokable without __invoke, etc. Not our problem here.
        return $bindings;
    }

    foreach ($signature as $parameter) {
        $name = $parameter->getName();

        if (isset($bindings[$name]) || ! in_array($name, $parameters, true)) {
            continue;
        }

        $class = Reflector::getParameterClassName($parameter);

        if ($class === null || ! class_exists($class)) {
            continue;
        }

        try {
            $reflection = new ReflectionClass($class);

            if (! $reflection->isInstantiable()) {
                continue;
            }

            // Avoid running constructors with side effects: route keys never depend on them
            // for Eloquent models, and getRouteKeyName() is the only thing we call.
            $instance = $reflection->getConstructor()?->getNumberOfRequiredParameters()
                ? $reflection->newInstanceWithoutConstructor()
                : $app->make($class);

            $bindings[$name] = (string) $instance->getRouteKeyName();
        } catch (Throwable) {
            continue;
        }
    }

    return $bindings;
}
