<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Artisan;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Process\Process;
use Tests\TestCase;

/**
 * Runs the manifest script exactly as the Vite plugin does:
 * `php node_modules/@osaris-uk/roots/php/manifest.php` from the app root.
 */
class RootsManifestTest extends TestCase
{
    protected function tearDown(): void
    {
        Artisan::call('route:clear');
        parent::tearDown();
    }

    private function manifest(): array
    {
        $process = new Process([PHP_BINARY, 'node_modules/@osaris-uk/roots/php/manifest.php'], base_path());
        $process->mustRun();

        return json_decode($process->getOutput(), true, flags: JSON_THROW_ON_ERROR);
    }

    public static function caching(): array
    {
        return ['uncached' => [false], 'route:cache' => [true]];
    }

    #[DataProvider('caching')]
    public function test_it_describes_every_named_route(bool $cached): void
    {
        if ($cached) {
            Artisan::call('route:cache');
        }

        $manifest = $this->manifest();
        $routes = $manifest['routes'];

        $this->assertSame(1, $manifest['version']);

        // Explicit binding field `{post:slug}` + implicit default key on the same route.
        $this->assertSame([
            'uri' => 'posts/{post}/comments/{comment}',
            'domain' => null,
            'methods' => ['GET', 'HEAD'],
            'wheres' => [],
            'parameters' => ['post', 'comment'],
            'optional' => [],
            'bindings' => ['post' => 'slug', 'comment' => 'id'],
        ], $routes['posts.comments.show']);

        // Implicit key from getRouteKeyName(), on a closure route.
        $this->assertSame(['tag' => 'name'], $routes['tags.show']['bindings']);

        // Optional params and wheres.
        $this->assertSame(['year', 'month'], $routes['archive']['parameters']);
        $this->assertSame(['month'], $routes['archive']['optional']);
        $this->assertSame(['year' => '[0-9]{4}', 'month' => '[0-9]{1,2}'], $routes['archive']['wheres']);

        // Domain params come first.
        $this->assertSame('{account}.example.test', $routes['tenant.dashboard']['domain']);
        $this->assertSame(['account'], $routes['tenant.dashboard']['parameters']);

        // Scalars have no binding.
        $this->assertSame([], $routes['tracks.show']['bindings']);
    }

    #[DataProvider('caching')]
    public function test_it_excludes_unnamed_routes_and_runtime_values(bool $cached): void
    {
        if ($cached) {
            Artisan::call('route:cache');
        }

        $manifest = $this->manifest();

        $this->assertSame(['version', 'routes'], array_keys($manifest));
        foreach (array_keys($manifest['routes']) as $name) {
            $this->assertStringStartsNotWith('generated::', $name);
        }
        $this->assertNotContains('unnamed', array_column($manifest['routes'], 'uri'));

        // URL::defaults() is runtime-only: `{locale}` is a plain required parameter here.
        $this->assertSame(['locale'], $manifest['routes']['about']['parameters']);
        $json = json_encode($manifest);
        $this->assertStringNotContainsString('"url"', $json);
        $this->assertStringNotContainsString('"port"', $json);
        $this->assertStringNotContainsString('"defaults"', $json);
    }

    public function test_it_fails_loudly_outside_a_laravel_app(): void
    {
        $process = new Process([PHP_BINARY, base_path('node_modules/@osaris-uk/roots/php/manifest.php')], sys_get_temp_dir());
        $process->run();

        $this->assertSame(2, $process->getExitCode());
        $this->assertStringContainsString('run this script from the Laravel application root', $process->getErrorOutput());
    }

    public function test_the_inertia_shared_prop_carries_current_route_state(): void
    {
        $this->get('/tracks/42/lyrics')
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('roots.route.name', 'tracks.lyrics')
                ->where('roots.route.params', ['track' => '42'])
                ->where('roots.url', 'http://localhost')
            );

        $this->get('/en/about')
            ->assertInertia(fn ($page) => $page
                ->where('roots.route.name', 'about')
                ->where('roots.defaults', ['locale' => 'en'])
            );
    }
}
